import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { got, must, supabase } from "@/lib/supabase/server";
import { CONTENT_STATUSES, PROJECT_KINDS, PROJECT_STATUSES, TASK_STATUSES } from "@/lib/config";
import { todayWIB } from "@/lib/util";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import {
  addTask, aiDraftReport, aiPlanContent, aiPlanTasks, deleteContent, deleteTask,
  saveReport, updateContent, updateProject, updateTask,
} from "../../actions";

type Project = {
  id: number; code: string; agency: string; title: string; kind: keyof typeof PROJECT_KINDS; status: string;
  scope: string | null; dp_received: boolean; revision_limit: number | null; start_date: string | null;
  due_date: string | null; client: string;
};

// Aksi AI (Claude) bisa memakan puluhan detik; naikkan batas fungsi Vercel untuk halaman yang memicunya.
export const maxDuration = 60;

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  await requireUser();
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n)) notFound();
  const sb = await supabase();
  const p = must(await sb.from("project_overview").select("*").eq("id", n).maybeSingle()) as Project | null;
  if (!p) notFound();
  const [usersR, tasksR, contentR, reportsR] = await Promise.all([
    sb.from("profiles").select("id, name").order("name"),
    sb
      .from("tasks")
      .select("*")
      .eq("project_id", p.id)
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("id"),
    sb.from("content_items").select("*").eq("project_id", p.id).order("publish_date", { ascending: false }).limit(120),
    sb.from("reports").select("id, period, body").eq("project_id", p.id).order("period", { ascending: false }),
  ]);
  const users = got(usersR) as { id: string; name: string }[];
  // Tugas selesai di urutan bawah (urutan tenggat tetap dari query).
  const tasksAll = got(tasksR) as { id: number; title: string; status: string; assignee_id: string | null; due_date: string | null; ai_generated: boolean }[];
  const tasks = [...tasksAll.filter((t) => t.status !== "selesai"), ...tasksAll.filter((t) => t.status === "selesai")];
  const content = got(contentR) as { id: number; publish_date: string; platform: string; pillar: string | null; idea: string; caption: string | null; status: string; ai_generated: boolean }[];
  const reports = got(reportsR) as { id: number; period: string; body: string }[];
  const today = todayWIB();
  const thisMonth = today.slice(0, 7);

  return (
    <>
      <h1><AgencyTag agency={p.agency} /> {p.code} · {p.client}</h1>
      <Flash searchParams={searchParams} />

      <form className="panel" action={updateProject}>
        <input type="hidden" name="id" value={p.id} />
        <div className="grid3">
          <div><label>Judul</label><input name="title" defaultValue={p.title} /></div>
          <div><label>Status</label>
            <select name="status" defaultValue={p.status}>{Object.entries(PROJECT_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div><label>Jenis</label><input value={PROJECT_KINDS[p.kind]} disabled /></div>
          <div><label>Mulai</label><input type="date" name="start_date" defaultValue={p.start_date ?? ""} /></div>
          <div><label>Tenggat</label><input type="date" name="due_date" defaultValue={p.due_date ?? ""} /></div>
          <div><label>Batas revisi</label><input type="number" min={0} name="revision_limit" defaultValue={p.revision_limit ?? ""} /></div>
        </div>
        <label>Scope</label><textarea name="scope" defaultValue={p.scope ?? ""} />
        <div className="row" style={{ marginTop: 10 }}>
          <label className="row" style={{ margin: 0 }}><input type="checkbox" name="dp_received" defaultChecked={!!p.dp_received} /> DP sudah diterima</label>
          <label className="row" style={{ margin: 0 }}><input type="checkbox" name="override_dp" /> lanjut tanpa DP (disetujui)</label>
          <button>Simpan</button>
        </div>
      </form>

      <div className="panel">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2>Tugas</h2>
          <form action={aiPlanTasks}>
            <input type="hidden" name="project_id" value={p.id} />
            <button className="ai small">Pecah scope jadi tugas (AI)</button>
          </form>
        </div>
        <table>
          <thead><tr><th>Tugas</th><th>PIC</th><th>Tenggat</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id}>
                <td>{t.title} {t.ai_generated ? <span className="tag ai">AI</span> : null}</td>
                <td colSpan={3}>
                  <form action={updateTask} className="row">
                    <input type="hidden" name="id" value={t.id} />
                    <select name="assignee_id" defaultValue={t.assignee_id ?? ""} style={{ width: 140 }}>
                      <option value="">-</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                    </select>
                    <input type="date" name="due_date" defaultValue={t.due_date ?? ""} style={{ width: 150 }}
                      className={t.due_date && t.due_date < today && t.status !== "selesai" ? "overdue" : undefined} />
                    <select name="status" defaultValue={t.status} style={{ width: 130 }}>
                      {Object.entries(TASK_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                    <button className="small ghost">Simpan</button>
                  </form>
                </td>
                <td><form action={deleteTask}><input type="hidden" name="id" value={t.id} /><button className="small danger">Hapus</button></form></td>
              </tr>
            ))}
          </tbody>
        </table>
        <form action={addTask} className="row" style={{ marginTop: 10 }}>
          <input type="hidden" name="project_id" value={p.id} />
          <input name="title" placeholder="Tugas baru" required style={{ flex: 2, width: "auto" }} />
          <select name="assignee_id" style={{ width: 140 }}><option value="">PIC</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
          <input type="date" name="due_date" style={{ width: 150 }} />
          <button className="small">Tambah</button>
        </form>
      </div>

      {p.agency === "NRT" && (
        <div className="panel" id="konten">
          <h2>Kalender konten</h2>
          <form action={aiPlanContent} className="panel">
            <div className="grid3">
              <div><label>Bulan</label><input type="month" name="month" defaultValue={thisMonth} required /></div>
              <div><label>Jumlah konten</label><input type="number" name="count" min={1} max={31} defaultValue={12} /></div>
            </div>
            <label>Arah/brief bulan ini (produk, promo, momen, tone)</label>
            <textarea name="brief" required placeholder="Mis. launching menu baru akhir bulan, tone hangat, fokus Reels behind the scene" />
            <div style={{ marginTop: 10 }}><button className="ai">Buat draf kalender + caption (AI)</button></div>
          </form>
          <table>
            <thead><tr><th>Tanggal</th><th>Platform</th><th>Ide</th><th>Caption &amp; status</th><th></th></tr></thead>
            <tbody>
              {content.map((c) => (
                <tr key={c.id}>
                  <td>{c.publish_date}</td>
                  <td>{c.platform}<div className="muted">{c.pillar}</div></td>
                  <td>{c.idea} {c.ai_generated ? <span className="tag ai">AI</span> : null}</td>
                  <td style={{ minWidth: 320 }}>
                    <form action={updateContent}>
                      <input type="hidden" name="id" value={c.id} />
                      <textarea name="caption" defaultValue={c.caption ?? ""} rows={4} />
                      <div className="row" style={{ marginTop: 4 }}>
                        <input type="date" name="publish_date" defaultValue={c.publish_date} style={{ width: 150 }} />
                        <select name="status" defaultValue={c.status} style={{ width: 140 }}>
                          {Object.entries(CONTENT_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                        </select>
                        <button className="small ghost">Simpan</button>
                      </div>
                    </form>
                  </td>
                  <td><form action={deleteContent}><input type="hidden" name="id" value={c.id} /><button className="small danger">Hapus</button></form></td>
                </tr>
              ))}
            </tbody>
          </table>
          {content.length === 0 && <p className="muted">Belum ada konten.</p>}
        </div>
      )}

      <div className="panel" id="laporan">
        <h2>Laporan ke klien</h2>
        <form action={aiDraftReport} className="row">
          <input type="hidden" name="project_id" value={p.id} />
          <input type="month" name="period" defaultValue={thisMonth} required style={{ width: 180 }} />
          <button className="ai small">Susun draf laporan (AI)</button>
        </form>
        <p className="muted">AI hanya memakai tugas dan konten yang tercatat di sini. Angka insight (reach, engagement) harus diisi manual.</p>
        {reports.map((r) => (
          <form key={r.id} action={saveReport} style={{ marginTop: 12 }}>
            <input type="hidden" name="id" value={r.id} />
            <label>Periode {r.period}</label>
            <textarea name="body" defaultValue={r.body} rows={14} />
            <div style={{ marginTop: 6 }}><button className="small ghost">Simpan laporan</button></div>
          </form>
        ))}
      </div>
    </>
  );
}

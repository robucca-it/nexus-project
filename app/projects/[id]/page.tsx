import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { CONTENT_STATUSES, PROJECT_KINDS, PROJECT_STATUSES, TASK_STATUSES } from "@/lib/config";
import { todayWIB } from "@/lib/util";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import {
  addTask, aiDraftReport, aiPlanTasks, deleteTask, saveReport, updateProject, updateTask,
} from "../../actions";

type Project = {
  id: number; code: string; agency: string; title: string; kind: keyof typeof PROJECT_KINDS; status: string;
  scope: string | null; dp_received: number; revision_limit: number | null; start_date: string | null;
  due_date: string | null; client: string;
};

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id } = await params;
  const conn = db();
  const p = conn
    .prepare("SELECT p.*, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as Project | undefined;
  if (!p || !canAccess(user, p.agency)) notFound();
  // PIC hanya dari divisi proyek ini atau super admin.
  const users = conn.prepare("SELECT id, name FROM users WHERE agency IN (?, 'ALL') ORDER BY name").all(p.agency) as { id: number; name: string }[];
  const tasks = conn
    .prepare("SELECT * FROM tasks WHERE project_id=? ORDER BY status='selesai', due_date IS NULL, due_date, id")
    .all(p.id) as { id: number; title: string; status: string; assignee_id: number | null; due_date: string | null; ai_generated: number }[];
  const reports = conn
    .prepare("SELECT id, period, body FROM reports WHERE project_id=? ORDER BY period DESC")
    .all(p.id) as { id: number; period: string; body: string }[];
  const today = todayWIB();
  const thisMonth = today.slice(0, 7);
  const contentCounts = Object.fromEntries(
    (conn
      .prepare("SELECT status, COUNT(*) AS n FROM content_items WHERE project_id=? AND substr(publish_date,1,7)=? GROUP BY status")
      .all(p.id, thisMonth) as { status: string; n: number }[]).map((r) => [r.status, r.n]),
  ) as Record<string, number>;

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
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 style={{ margin: 0 }}>Konten sosial media</h2>
            <Link href={`/projects/${p.id}/konten?m=${thisMonth}`}>Buka alur konten →</Link>
          </div>
          <p className="muted">Strategi &amp; pilar dari brief, kalender bulanan, paket konten per post, dan approval klien lewat link pratinjau.</p>
          <p className="row">
            {Object.entries(CONTENT_STATUSES).map(([k, v]) => <span key={k} className={`tag st-${k}`}>{v} {contentCounts[k] ?? 0}</span>)}
            <span className="muted">bulan {thisMonth}</span>
          </p>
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

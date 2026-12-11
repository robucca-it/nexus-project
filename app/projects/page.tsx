import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { got, must, supabase } from "@/lib/supabase/server";
import { AGENCIES, PROJECT_KINDS, PROJECT_STATUSES, isKey } from "@/lib/config";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { createProjectAction } from "../actions";

export default async function ProjectsPage({ searchParams }: { searchParams: SearchParams }) {
  await requireUser();
  const sp = await searchParams;
  const agency = isKey(AGENCIES, sp.agency) ? sp.agency : null;
  let q = (await supabase())
    .from("project_overview")
    .select("id, code, agency, title, kind, status, dp_received, due_date, client, open_tasks")
    .order("code", { ascending: false })
    .limit(300);
  if (agency) q = q.eq("agency", agency);
  const rows = got(await q) as {
    id: number; code: string; agency: string; title: string; kind: keyof typeof PROJECT_KINDS;
    status: keyof typeof PROJECT_STATUSES; dp_received: boolean; due_date: string | null; client: string; open_tasks: number;
  }[];
  return (
    <>
      <h1>Proyek</h1>
      <Flash searchParams={searchParams} />
      <nav className="seg" aria-label="Filter agency">
        <Link href="/projects" aria-current={agency === null ? "page" : undefined}>Semua</Link>
        <Link href="/projects?agency=NRT" aria-current={agency === "NRT" ? "page" : undefined}>Studio Narta</Link>
        <Link href="/projects?agency=WPB" aria-current={agency === "WPB" ? "page" : undefined}>WP Build</Link>
      </nav>
      <div className="panel">
        <table>
          <thead><tr><th>Kode</th><th>Klien</th><th>Judul</th><th>Jenis</th><th>Status</th><th>DP</th><th>Tenggat</th><th>Tugas terbuka</th></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td><AgencyTag agency={p.agency} /> <Link href={`/projects/${p.id}`}>{p.code}</Link></td>
                <td>{p.client}</td><td>{p.title}</td><td>{PROJECT_KINDS[p.kind]}</td>
                <td>{PROJECT_STATUSES[p.status] ?? p.status}</td>
                <td>{p.dp_received ? "✓" : <span className="overdue">belum</span>}</td>
                <td>{p.due_date ?? "-"}</td><td>{p.open_tasks}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="muted">Belum ada proyek.</p>}
      </div>
      <form className="panel" action={createProjectAction}>
        <h2>Proyek baru</h2>
        <div className="grid3">
          <div><label>Agency</label><select name="agency" required>{Object.entries(AGENCIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div><label>Jenis</label><select name="kind">{Object.entries(PROJECT_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div><label>Klien</label><input name="client_name" required /></div>
          <div><label>Judul</label><input name="title" required /></div>
          <div><label>Mulai</label><input type="date" name="start_date" /></div>
          <div><label>Tenggat</label><input type="date" name="due_date" /></div>
        </div>
        <label>Scope (dipakai AI untuk memecah tugas)</label><textarea name="scope" />
        <div style={{ marginTop: 10 }}><button>Buat proyek</button></div>
      </form>
    </>
  );
}

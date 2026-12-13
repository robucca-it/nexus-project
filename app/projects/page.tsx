import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AGENCIES, PROJECT_KINDS, PROJECT_STATUSES, isKey } from "@/lib/config";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { createProjectAction } from "../actions";
import { scopeOf } from "@/lib/access";

export default async function ProjectsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const scope = scopeOf(user);
  const agency = scope ?? (isKey(AGENCIES, sp.agency) ? sp.agency : null);
  const agencyOptions = Object.entries(AGENCIES).filter(([k]) => !scope || k === scope);
  const rows = db()
    .prepare(
      `SELECT p.id, p.code, p.agency, p.title, p.kind, p.status, p.dp_received, p.due_date, c.name AS client,
         (SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id AND t.status!='selesai') AS open_tasks
       FROM projects p JOIN clients c ON c.id=p.client_id
       WHERE (? IS NULL OR p.agency=?) ORDER BY p.code DESC LIMIT 300`,
    )
    .all(agency, agency) as {
      id: number; code: string; agency: string; title: string; kind: keyof typeof PROJECT_KINDS;
      status: keyof typeof PROJECT_STATUSES; dp_received: number; due_date: string | null; client: string; open_tasks: number;
    }[];
  return (
    <>
      <h1>Proyek</h1>
      <Flash searchParams={searchParams} />
      {!scope && <nav className="seg" aria-label="Filter agency">
        <Link href="/projects" aria-current={agency === null ? "page" : undefined}>Semua</Link>
        <Link href="/projects?agency=NRT" aria-current={agency === "NRT" ? "page" : undefined}>Studio Narta</Link>
        <Link href="/projects?agency=WPB" aria-current={agency === "WPB" ? "page" : undefined}>WP Build</Link>
      </nav>}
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
          <div><label>Agency</label><select name="agency" required>{agencyOptions.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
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

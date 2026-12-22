import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AGENCIES, PROJECT_KINDS, PROJECT_STATUSES, isKey } from "@/lib/config";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader, StatusTag } from "@/lib/ui/Page";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { fmtDate, todayWIB } from "@/lib/util";
import { createProjectAction } from "../actions";
import { scopeOf } from "@/lib/access";
import { listBrands } from "@/lib/brands";
import { AgencyBrandFields } from "@/lib/ui/AgencyBrandFields";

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
  const brands = listBrands(db(), user).map(({ id, name, agency }) => ({ id, name, agency }));
  const today = todayWIB();
  return (
    <>
      <PageHeader title="Proyek" icon="projects" color="#ff9500" sub={rows.length ? `${rows.length} proyek` : undefined}>
        <Link href="/brands" className="btn ghost small d-only"><Icon name="brand" />Brand</Link>
        <Link href="/invoice" className="btn ghost small d-only"><Icon name="receipt" />Invoice</Link>
        <Link href="/petty-cash" className="btn ghost small d-only"><Icon name="wallet" />Petty cash</Link>
      </PageHeader>
      <Flash searchParams={searchParams} />
      {!scope && <nav className="seg" aria-label="Filter agency">
        <Link href="/projects" aria-current={agency === null ? "page" : undefined}>Semua</Link>
        <Link href="/projects?agency=NRT" aria-current={agency === "NRT" ? "page" : undefined}>Studio Narta</Link>
        <Link href="/projects?agency=WPB" aria-current={agency === "WPB" ? "page" : undefined}>WP Build</Link>
      </nav>}
      <details className="disc" open={rows.length === 0}>
        <summary><Icon name="plus" />Proyek baru</summary>
        <form className="disc-b" action={createProjectAction}>
          <div className="grid3">
            <AgencyBrandFields agencies={agencyOptions} brands={brands} />
            <div><label htmlFor="pk">Jenis</label><select id="pk" name="kind">{Object.entries(PROJECT_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><label htmlFor="pc">Klien</label><input id="pc" name="client_name" required /></div>
            <div><label htmlFor="pt">Judul</label><input id="pt" name="title" required /></div>
            <div><label htmlFor="ps">Mulai</label><input id="ps" type="date" name="start_date" /></div>
            <div><label htmlFor="pd">Deadline</label><input id="pd" type="date" name="due_date" /></div>
          </div>
          <label htmlFor="psc">Scope</label><textarea id="psc" name="scope" />
          <div className="actions"><Submit pendingText="Membuat…">Bikin proyek</Submit></div>
        </form>
      </details>
      <div className="panel">
        {rows.length === 0 ? <Empty title="Belum ada proyek" /> : (
          <table className="rt">
            <thead><tr><th>Proyek</th><th>Klien</th><th>Status</th><th>DP</th><th>Deadline</th><th>Tugas terbuka</th></tr></thead>
            <tbody>
              {rows.map((p) => {
                const closed = p.status === "selesai" || p.status === "batal";
                const over = !closed && !!p.due_date && p.due_date < today;
                return (
                  <tr key={p.id}>
                    <td className="pri">
                      <Link href={`/projects/${p.id}`}>{p.title}</Link>
                      <div className="row muted" style={{ gap: 8, fontWeight: 400, marginTop: 2 }}><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{PROJECT_KINDS[p.kind]}</span></div>
                    </td>
                    <td data-l="Klien" className="nl">{p.client}</td>
                    <td data-l="Status" className="nl st"><StatusTag status={p.status} label={PROJECT_STATUSES[p.status] ?? p.status} /></td>
                    <td data-l="DP" className={p.dp_received ? "nil" : undefined}>{p.dp_received ? <span className="tag dot t-green">Diterima</span> : <span className="tag over">Belum</span>}</td>
                    <td data-l="Deadline" className={`num${over ? " overdue" : ""}${p.due_date ? "" : " nil"}`}>{fmtDate(p.due_date, true)}{over ? " · telat" : ""}</td>
                    <td data-l="Tugas terbuka" className={`num${p.open_tasks ? "" : " nil"}`}>{p.open_tasks}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

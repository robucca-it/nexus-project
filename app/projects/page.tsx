import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AGENCIES, PROJECT_KINDS, PROJECT_STATUSES, isKey } from "@/lib/config";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader, StatusTag } from "@/lib/ui/Page";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { todayWIB } from "@/lib/util";
import { createProjectAction } from "../actions";
import { scopeOf } from "@/lib/access";
import { mayDeleteProject } from "@/lib/projectDelete";
import { listBrands } from "@/lib/brands";
import { projectCards } from "@/lib/dashboard";
import { NavSelect } from "@/lib/ui/NavSelect";
import { ProjectCards, ProjectTabs } from "@/lib/ui/ProjectCards";
import { AgencyBrandFields } from "@/lib/ui/AgencyBrandFields";
import { getT } from "@/lib/i18nServer";
import { plural } from "@/lib/i18n";

export default async function ProjectsPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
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
  // Versi HP: kartu, dipisah aktif/arsip. Divisi dipilih lewat daftar di judul.
  const closed = sp.arsip === "1";
  const cards = { open: projectCards(db(), agency, false), closed: projectCards(db(), agency, true) };
  const url = (a: string | null, archive: boolean) => {
    const q = new URLSearchParams({ ...(a && !scope ? { agency: a } : {}), ...(archive ? { arsip: "1" } : {}) }).toString();
    return q ? `/projects?${q}` : "/projects";
  };
  return (
    <>
      <PageHeader title={t("Proyek", "Projects")} icon="projects" color="#ff9500" sub={rows.length ? t(`${rows.length} proyek`, `${rows.length} ${plural(rows.length, "project")}`) : undefined}>
        <Link href="/brands" className="btn ghost small d-only"><Icon name="brand" />{t("Brand", "Brands")}</Link>
        <Link href="/invoice" className="btn ghost small d-only"><Icon name="receipt" />{t("Invoice", "Invoices")}</Link>
        <Link href="/petty-cash" className="btn ghost small d-only"><Icon name="wallet" />{t("Kas kecil", "Petty cash")}</Link>
        {!scope && <NavSelect label={t("Filter divisi", "Filter by division")} value={url(agency, closed)}
          options={[{ href: url(null, closed), label: t("Semua divisi", "All divisions") }, ...Object.entries(AGENCIES).map(([k, v]) => ({ href: url(k, closed), label: v }))]} />}
      </PageHeader>
      <Flash searchParams={searchParams} />
      {!scope && <nav className="seg d-only" aria-label={t("Filter agency", "Filter by division")}>
        <Link href="/projects" aria-current={agency === null ? "page" : undefined}>{t("Semua", "All")}</Link>
        <Link href="/projects?agency=NRT" aria-current={agency === "NRT" ? "page" : undefined}>Studio Narta</Link>
        <Link href="/projects?agency=WPB" aria-current={agency === "WPB" ? "page" : undefined}>WP Build</Link>
      </nav>}
      <details className="disc" id="baru" open={rows.length === 0 || sp.baru === "1"}>
        <summary><Icon name="plus" />{t("Proyek baru", "New project")}</summary>
        <form className="disc-b" action={createProjectAction}>
          <div className="grid3">
            <AgencyBrandFields agencies={agencyOptions} brands={brands} />
            <div><label htmlFor="pk">{t("Jenis", "Type")}</label><select id="pk" name="kind">{Object.entries(PROJECT_KINDS).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></div>
            <div><label htmlFor="pc">{t("Klien", "Client")}</label><input id="pc" name="client_name" required /></div>
            <div><label htmlFor="pt">{t("Judul", "Title")}</label><input id="pt" name="title" required /></div>
            <div className="w6"><label htmlFor="ps">{t("Tanggal mulai", "Start date")}</label><input id="ps" type="date" name="start_date" /></div>
            <div className="w6"><label htmlFor="pd">{t("Tenggat", "Due date")}</label><input id="pd" type="date" name="due_date" /></div>
          </div>
          <label htmlFor="psc">{t("Lingkup pekerjaan", "Scope of work")}</label><textarea id="psc" name="scope" />
          <div className="actions"><Submit pendingText={t("Membuat…", "Creating…")}>{t("Buat proyek", "Create project")}</Submit></div>
        </form>
      </details>
      <section className="m-only" aria-label={t("Daftar proyek", "Project list")}>
        <ProjectTabs t={t} closed={closed} open={cards.open.length} archived={cards.closed.length} href={(a) => url(agency, a)} />
        <ProjectCards t={t} rows={closed ? cards.closed : cards.open} today={today} mayDelete={mayDeleteProject(user)} empty={closed ? t("Belum ada proyek di arsip", "No closed projects") : t("Belum ada proyek aktif", "No active projects")} />
      </section>
      <div className="panel d-only">
        {rows.length === 0 ? <Empty title={t("Belum ada proyek", "No projects yet")} /> : (
          <table className="rt">
            <thead><tr><th>{t("Proyek", "Project")}</th><th>{t("Klien", "Client")}</th><th>Status</th><th>{t("DP", "Down payment")}</th><th>{t("Tenggat", "Due date")}</th><th>{t("Tugas terbuka", "Open tasks")}</th></tr></thead>
            <tbody>
              {rows.map((p) => {
                const closed = p.status === "selesai" || p.status === "batal";
                const over = !closed && !!p.due_date && p.due_date < today;
                return (
                  <tr key={p.id}>
                    <td className="pri">
                      <Link href={`/projects/${p.id}`}>{p.title}</Link>
                      <div className="row muted" style={{ gap: 8, fontWeight: 400, marginTop: 2 }}><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{t(PROJECT_KINDS[p.kind])}</span></div>
                    </td>
                    <td data-l={t("Klien", "Client")} className="nl">{p.client}</td>
                    <td data-l="Status" className="nl st"><StatusTag status={p.status} label={t(PROJECT_STATUSES[p.status] ?? p.status)} /></td>
                    <td data-l={t("DP", "Down payment")} className={p.dp_received ? "nil" : undefined}>{p.dp_received ? <span className="tag dot t-green">{t("Diterima", "Received")}</span> : <span className="tag over">{t("Belum", "No")}</span>}</td>
                    <td data-l={t("Tenggat", "Due date")} className={`num${over ? " overdue" : ""}${p.due_date ? "" : " nil"}`}>{t.date(p.due_date, true)}{over ? t(" · terlambat", " · overdue") : ""}</td>
                    <td data-l={t("Tugas terbuka", "Open tasks")} className={`num${p.open_tasks ? "" : " nil"}`}>{p.open_tasks}</td>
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

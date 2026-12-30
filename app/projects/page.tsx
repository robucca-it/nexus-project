import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AGENCIES, PROJECT_KINDS, isKey } from "@/lib/config";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { createProjectAction } from "../actions";
import { scopeOf } from "@/lib/access";
import { mayDeleteProject } from "@/lib/projectDelete";
import { listBrands } from "@/lib/brands";
import { projectCards } from "@/lib/dashboard";
import { RouteDialog } from "@/lib/ui/RouteDialog";
import { NavSelect } from "@/lib/ui/NavSelect";
import { ProjectCards, ProjectTabs } from "@/lib/ui/ProjectCards";
import { AgencyBrandFields } from "@/lib/ui/AgencyBrandFields";
import { getT } from "@/lib/i18nServer";

export default async function ProjectsPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const sp = await searchParams;
  const scope = scopeOf(user);
  const agency = scope ?? (isKey(AGENCIES, sp.agency) ? sp.agency : null);
  const agencyOptions = Object.entries(AGENCIES).filter(([k]) => !scope || k === scope);
  const brands = listBrands(db(), user).map(({ id, name, agency }) => ({ id, name, agency }));
  // Dipisah aktif/arsip. Di HP berupa kartu, dan divisi dipilih lewat daftar di judul.
  const closed = sp.arsip === "1";
  const cards = { open: projectCards(db(), agency, false), closed: projectCards(db(), agency, true) };
  const rows = closed ? cards.closed : cards.open;
  const empty = closed ? t("Belum ada proyek di arsip", "No archived projects") : t("Belum ada proyek aktif", "No active projects");
  const url = (a: string | null, archive: boolean) => {
    const q = new URLSearchParams({ ...(a && !scope ? { agency: a } : {}), ...(archive ? { arsip: "1" } : {}) }).toString();
    return q ? `/projects?${q}` : "/projects";
  };
  const here = url(agency, closed);
  const divisions = [{ href: url(null, closed), label: t("Semua divisi", "All divisions") }, ...Object.entries(AGENCIES).map(([k, v]) => ({ href: url(k, closed), label: v }))];
  const adding = sp.baru === "1"; // jendela formulir baru
  return (
    <>
      <PageHeader title={t("Proyek", "Projects")} icon="projects" color="#ff9500">
        <Link href="/brands" className="btn ghost small d-only"><Icon name="brand" />{t("Brand", "Brands")}</Link>
        <Link href="/invoice" className="btn ghost small d-only"><Icon name="receipt" />{t("Invoice", "Invoices")}</Link>
        <Link href="/petty-cash" className="btn ghost small d-only"><Icon name="wallet" />{t("Kas kecil", "Petty cash")}</Link>
        {!scope && <NavSelect label={t("Filter divisi", "Filter by division")} value={here} options={divisions} />}
      </PageHeader>
      {!adding && <Flash searchParams={searchParams} />}
      <div className="lbar">
        <ProjectTabs t={t} closed={closed} open={cards.open.length} archived={cards.closed.length} href={(a) => url(agency, a)} />
        {!scope && <NavSelect className="nsel d-only" label={t("Filter divisi", "Filter by division")} value={here} options={divisions} />}
        <Link href={`${here}${here.includes("?") ? "&" : "?"}baru=1`} scroll={false} className="btn" aria-label={t("Proyek baru", "New project")}><Icon name="plus" /><span>{t("Proyek baru", "New project")}</span></Link>
      </div>
      {adding && (
        <RouteDialog title={t("Proyek baru", "New project")} closeHref={here}>
          <form action={createProjectAction} data-guard>
            <Flash searchParams={searchParams} />
            <div className="grid2">
              <AgencyBrandFields agencies={agencyOptions} brands={brands} />
              <div className="w6"><label htmlFor="pk">{t("Jenis", "Type")}</label><select id="pk" name="kind">{Object.entries(PROJECT_KINDS).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></div>
              <div className="w6"><label htmlFor="pc">{t("Klien", "Client")}</label><input id="pc" name="client_name" required /></div>
            </div>
            <label htmlFor="pt">{t("Judul", "Title")}</label><input id="pt" name="title" required />
            <label htmlFor="psc">{t("Lingkup pekerjaan", "Scope of work")}</label><textarea id="psc" name="scope" />
            <div className="actions"><Submit pendingText={t("Membuat…", "Creating…")}>{t("Buat proyek", "Create project")}</Submit></div>
          </form>
        </RouteDialog>
      )}
      <section className="m-only" aria-label={t("Daftar proyek", "Project list")}>
        <ProjectCards t={t} rows={rows} mayDelete={mayDeleteProject(user)} empty={empty} />
      </section>
      <div className="panel d-only">
        {rows.length === 0 ? <Empty title={empty} /> : (
          <table className="rt">
            <thead><tr><th>{t("Proyek", "Project")}</th><th>{t("Klien", "Client")}</th><th>{t("Tugas terbuka", "Open tasks")}</th></tr></thead>
            <tbody>
              {rows.map((p) => (
                  <tr key={p.id}>
                    <td className="pri">
                      <Link href={`/projects/${p.id}`}>{p.title}</Link>
                      <div className="row muted" style={{ gap: 8, fontWeight: 400, marginTop: 2 }}><AgencyTag agency={p.agency} /><span>{t(PROJECT_KINDS[p.kind])}</span></div>
                    </td>
                    <td data-l={t("Klien", "Client")} className="nl">{p.client}</td>
                    <td data-l={t("Tugas terbuka", "Open tasks")} className={`num${p.tasks > p.done ? "" : " nil"}`}>{p.tasks - p.done}</td>
                  </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

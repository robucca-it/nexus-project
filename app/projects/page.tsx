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
import { clientBrandOptions, listBrands } from "@/lib/brands";
import { GENERAL_CLIENT_NAME } from "@/lib/workspace";
import { projectCards } from "@/lib/dashboard";
import { RouteDialog } from "@/lib/ui/RouteDialog";
import { NavSelect } from "@/lib/ui/NavSelect";
import { ProjectCards, type ProjectRow } from "@/lib/ui/ProjectCards";
import { ClientBrandFields } from "@/lib/ui/ClientBrandFields";
import { getT } from "@/lib/i18nServer";

export default async function ProjectsPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const sp = await searchParams;
  const scope = scopeOf(user);
  const agency = scope ?? (isKey(AGENCIES, sp.agency) ? sp.agency : null);
  const agencyOptions = Object.entries(AGENCIES).filter(([k]) => !scope || k === scope);
  // Fitur arsip dihapus (Hans 2026-12-30). Proyek yang telanjur diarsipkan tetap tampil, di urutan akhir dan bertanda.
  const rows: ProjectRow[] = [...projectCards(db(), agency, false), ...projectCards(db(), agency, true).map((p) => ({ ...p, archived: true }))];
  const empty = t("Belum ada proyek", "No projects yet");
  const url = (a: string | null) => (a && !scope ? `/projects?agency=${a}` : "/projects");
  const here = url(agency);
  const divisions = [{ href: url(null), label: t("Semua divisi", "All divisions") }, ...Object.entries(AGENCIES).map(([k, v]) => ({ href: url(k), label: v }))];
  const adding = sp.baru === "1"; // jendela formulir baru
  const brands = adding ? listBrands(db(), user).map(({ id, name, agency }) => ({ id, name, agency })) : [];
  const clients = adding ? clientBrandOptions(db(), user).filter((c) => c.name !== GENERAL_CLIENT_NAME) : [];
  return (
    <>
      <PageHeader title={t("Proyek", "Projects")} icon="projects" color="#ff9500">
        <Link href="/brands" className="btn ghost small d-only"><Icon name="brand" />{t("Brand", "Brands")}</Link>
        <Link href="/invoice" className="btn ghost small d-only"><Icon name="receipt" />{t("Invoice", "Invoices")}</Link>
        <Link href="/petty-cash" className="btn ghost small d-only"><Icon name="wallet" />{t("Kas kecil", "Petty cash")}</Link>
        {!scope && <NavSelect className="nsel" label={t("Filter divisi", "Filter by division")} value={here} options={divisions} />}
        <Link href={`${here}${here.includes("?") ? "&" : "?"}baru=1`} scroll={false} className="btn small add" aria-label={t("Proyek baru", "New project")}><Icon name="plus" /><span>{t("Proyek baru", "New project")}</span></Link>
      </PageHeader>
      {!adding && <Flash searchParams={searchParams} />}
      {adding && (
        <RouteDialog title={t("Proyek baru", "New project")} closeHref={here}>
          <form action={createProjectAction} data-guard>
            <Flash searchParams={searchParams} />
            <div className="grid2">
              <ClientBrandFields agencies={agencyOptions} brands={brands} clients={clients}>
                <div className="w6"><label htmlFor="pk">{t("Jenis", "Type")}</label><select id="pk" name="kind">{Object.entries(PROJECT_KINDS).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></div>
              </ClientBrandFields>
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
                      <div className="row muted" style={{ gap: 8, fontWeight: 400, marginTop: 2 }}><AgencyTag agency={p.agency} /><span>{t(PROJECT_KINDS[p.kind])}</span>{p.archived && <span className="tag dot t-gray">{t("Diarsipkan", "Archived")}</span>}</div>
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

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { isArchived } from "@/lib/config";
import { db } from "@/lib/db";
import {
  BRAND_CATEGORIES,
  entryTitle,
  brandProjects,
  canManageBrand,
  clientOptions,
  getBrand,
  linkableProjects,
  listEntries,
  type Actor,
  type Entry,
} from "@/lib/brands";
import { DOC_LIMITS } from "@/lib/briefFiles";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { DocCards } from "../DocCards";
import { EntryTag } from "../ui";
import { reactivateBrandAction, setProjectBrandAction, updateBrandAction } from "../actions";
import { getT } from "@/lib/i18nServer";
import { projectLabel } from "@/lib/projectNames";

const categoryLabel = (k: string) => BRAND_CATEGORIES[k]?.label ?? k;

export default async function BrandPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const sp = await searchParams;
  const id = Number((await params).id);
  // Tab lama: usulan pindah ke halaman Persetujuan (tautan di chat lama masih menunjuk ke sini).
  if (sp.tab === "usulan") redirect("/persetujuan");
  const conn = db();
  const brand = Number.isSafeInteger(id) ? getBrand(conn, user, id) : null;
  if (!brand) notFound();
  const manage = canManageBrand(user, brand.agency);
  const active = !brand.archived_at;
  const editing = manage && sp.edit === "1";
  const projectTab = sp.tab === "proyek";
  const entries = listEntries(conn, user, brand.id);
  const projects = brandProjects(conn, user, brand.id);
  const verified = entries.filter((e) => e.verified && e.status !== "arsip").length;
  const pending = active ? entries.filter((e) => e.status === "draf" || e.status === "menunggu").length : 0;
  const base = `/brands/${brand.id}`;

  return (
    <>
      <PageHeader wide back={{ href: "/brands", label: t("Brand", "Brands") }} title={brand.name}
        sub={<>
          <AgencyTag agency={brand.agency} />
          {brand.client && <span className="d-only">{brand.client}</span>}
          {!active && <span className="tag dot t-gray">{t("Diarsipkan", "Archived")}</span>}
          <span className="num">{verified}{t(" kartu terverifikasi", verified === 1 ? " verified card" : " verified cards")}</span>
          {pending > 0 && (manage ? <Link href="/persetujuan" className="num">{pending}{t(" menunggu persetujuan", " pending approval")}</Link> : <span className="num">{pending}{t(" menunggu persetujuan", " pending approval")}</span>)}
        </>}>
        {manage && !editing && <Link href={`${base}?edit=1`} className="btn ghost small">{t("Ubah brand", "Edit brand")}</Link>}
      </PageHeader>
      <Flash searchParams={searchParams} />
      {!active && <div className="alert note">{t("Brand ini diarsipkan. Isinya terkunci dan tidak digunakan AI.", "This brand is archived. Its content is locked and not used by the AI.")}</div>}

      {editing && (
        <div className="panel">
          <div className="ph2"><h2>{t("Ubah brand", "Edit brand")}</h2><Link href={base}>{t("Tutup", "Close")}</Link></div>
          <form action={updateBrandAction} key={`${brand.name}|${brand.client_id}`}>
            <input type="hidden" name="brand_id" value={brand.id} />
            <div className="grid2">
              <div><label htmlFor="s-name">{t("Nama brand", "Brand name")}</label><input id="s-name" name="name" required maxLength={100} defaultValue={brand.name} /></div>
              <div><label htmlFor="s-cl">{t("Klien", "Client")}</label>
                <select id="s-cl" name="client_id" defaultValue={brand.client_id ?? ""}>
                  <option value="">{t("Tanpa klien", "No client")}</option>{clientOptions(conn, user).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select></div>
            </div>
            <div className="actions"><Submit pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit></div>
          </form>
          {!active && <form action={reactivateBrandAction} className="actions">
            <input type="hidden" name="brand_id" value={brand.id} />
            <Submit pendingText={t("Mengaktifkan…", "Activating…")}>{t("Aktifkan kembali", "Reactivate")}</Submit>
          </form>}
        </div>
      )}

      <nav className="seg" aria-label={t("Bagian brand", "Brand sections")}>
        <Link href={base} aria-current={projectTab ? undefined : "page"}>{t("Pengetahuan", "Knowledge")}</Link>
        <Link href={`${base}?tab=proyek`} aria-current={projectTab ? "page" : undefined}>{t("Proyek", "Project")}{projects.length > 0 ? ` (${projects.length})` : ""}</Link>
      </nav>

      {projectTab
        ? <Projects user={user} brandId={brand.id} active={active} projects={projects} />
        : <Knowledge brandId={brand.id} entries={entries} active={active} show={sp.isi === "1"} />}
    </>
  );
}

async function Knowledge({ brandId, entries, active, show }: { brandId: number; entries: Entry[]; active: boolean; /** Baru saja diisi dari dokumen: isinya langsung terlihat. */ show: boolean }) {
  const t = await getT();
  const order = Object.keys(BRAND_CATEGORIES);
  const live = entries.filter((e) => e.status !== "arsip").sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category));
  const archived = entries.filter((e) => e.status === "arsip");
  const groups = [{ title: t("Isi brand", "Brand content"), items: live, open: show }, { title: t("Diarsipkan", "Archived"), items: archived, open: false }].filter((g) => g.items.length > 0);
  return (
    <>
      {active && (
        <section className="panel" data-drop={t("Isi dari dokumen", "Import from documents")} aria-labelledby="dok">
          <div className="ph2"><h2 id="dok">{t("Isi dari dokumen", "Import from documents")}</h2></div>
          <DocCards brandId={brandId} limits={DOC_LIMITS} />
        </section>
      )}
      {groups.map((g) => (
        <details className="disc chev" key={`${g.title}${g.items.length}`} open={g.open || undefined}>
          <summary><Icon name="chevron" />{g.title}<span className="muted num">{g.items.length}{t(" kartu", g.items.length === 1 ? " card" : " cards")}</span></summary>
          <div className="disc-b"><div className="bm-list">{g.items.map((e) => <Card key={e.id} e={e} brandId={brandId} />)}</div></div>
        </details>
      ))}
    </>
  );
}

/** Satu kartu di daftar. Isinya = yang dibaca AI bila ada versi resmi; selain itu versi terbarunya. */
async function Card({ e, brandId }: { e: Entry; brandId: number }) {
  const t = await getT();
  const shown = e.verified && e.status !== "ditolak" ? e.verified : e.head;
  const label = t(categoryLabel(e.category));
  const title = t(entryTitle(e.category, shown.title));
  const href = `/brands/${brandId}/kartu/${e.id}`;
  return (
    <div className="bm-item">
      <div className="bm-h">
        {title !== label && <span className="muted">{label}</span>}
        <Link href={href}><b>{title}</b></Link>
        <EntryTag status={e.status} />
      </div>
      <p className="bm-body bm-clip">{shown.body}</p>
    </div>
  );
}

async function Projects({ user, brandId, active, projects }: { user: Actor; brandId: number; active: boolean; projects: ReturnType<typeof brandProjects> }) {
  const t = await getT();
  const options = active ? linkableProjects(db(), user, brandId) : [];
  const back = (
    <>
      <input type="hidden" name="from" value="brand" /><input type="hidden" name="from_brand_id" value={brandId} />
    </>
  );
  return (
    <div className="panel">
      {options.length > 0 && (
        <form action={setProjectBrandAction} className="bm-link">
          <input type="hidden" name="brand_id" value={brandId} />{back}
          <label htmlFor="l-p" className="sr">{t("Proyek", "Project")}</label>
          <select id="l-p" name="project_id" required defaultValue="">
            <option value="" disabled>{t("Pilih proyek", "Select a project")}</option>
            {options.map((p) => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)}
          </select>
          <Submit className="small" pendingText={t("Menghubungkan…", "Linking…")}>{t("Hubungkan", "Link")}</Submit>
        </form>
      )}
      {projects.length === 0 ? <Empty title={t("Belum ada proyek", "No projects yet")} /> : (
        <table className="rt">
          <thead><tr><th>{t("Proyek", "Project")}</th><th /></tr></thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.id}>
                <td className="m-pri"><Link href={`/projects/${p.id}`}><b>{p.title}</b></Link> <span className="muted">{p.client}</span>{isArchived(p.status) && <> <span className="tag dot t-gray">{t("Diarsipkan", "Archived")}</span></>}</td>
                <td>
                  <form action={setProjectBrandAction}>
                    <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="brand_id" value="" />{back}
                    <Submit className="small ghost" pendingText={t("Melepas…", "Unlinking…")} confirmText={t(`Lepas "${p.title}" dari brand ini?`, `Unlink "${p.title}" from this brand?`)}>{t("Lepas", "Unlink")}</Submit>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

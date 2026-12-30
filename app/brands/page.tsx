import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { AGENCIES } from "@/lib/config";
import { db } from "@/lib/db";
import { canManageBrand, clientOptions, listBrands } from "@/lib/brands";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { ProjectTabs } from "@/lib/ui/ProjectTabs";
import { RouteDialog } from "@/lib/ui/RouteDialog";
import { Submit } from "@/lib/ui/Submit";
import { createBrandAction } from "./actions";
import { getT } from "@/lib/i18nServer";

export default async function BrandsPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const sp = await searchParams;
  const conn = db();
  // Fitur arsip dihapus (Hans 2026-12-30). Brand yang telanjur diarsipkan tetap tampil, di urutan akhir dan bertanda.
  const brands = [...listBrands(conn, user), ...listBrands(conn, user, { archived: true })];
  const waiting = brands.some((b) => b.pending > 0); // hanya sisa dari sebelum persetujuan kartu dihapus
  const scope = scopeOf(user);
  const agencies = Object.entries(AGENCIES).filter(([k]) => canManageBrand(user, k));
  const clients = agencies.length ? clientOptions(conn, user) : [];

  const adding = agencies.length > 0 && sp.baru === "1"; // jendela formulir baru
  return (
    <>
      <PageHeader title={t("Proyek", "Projects")} icon="projects" color="#ff9500">
        {agencies.length > 0 && <Link href="/brands?baru=1" scroll={false} className="btn small add" aria-label={t("Brand baru", "New brand")}><Icon name="plus" /><span>{t("Brand baru", "New brand")}</span></Link>}
      </PageHeader>
      <ProjectTabs t={t} now="brand" />
      {!adding && <Flash searchParams={searchParams} />}
      {adding && (
        <RouteDialog title={t("Brand baru", "New brand")} closeHref="/brands">
          <form action={createBrandAction} data-guard>
            <Flash searchParams={searchParams} />
            <label htmlFor="b-name">{t("Nama brand", "Brand name")}</label><input id="b-name" name="name" required maxLength={100} />
            <div className="grid2">
              <div className="w6"><label htmlFor="b-ag">{t("Divisi pemilik", "Owning division")}</label>
                <select id="b-ag" name="agency" required defaultValue={scope ?? undefined}>{agencies.map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></div>
              <div className="w6"><label htmlFor="b-cl">{t("Klien (opsional)", "Client (optional)")}</label>
                <select id="b-cl" name="client_id" defaultValue=""><option value="">{t("Tanpa klien", "No client")}</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            </div>
            <p className="muted">{t("Divisi tidak dapat diubah setelah brand dibuat.", "The division cannot be changed after the brand is created.")}</p>
            <div className="actions"><Submit pendingText={t("Membuat…", "Creating…")}>{t("Buat brand", "Create brand")}</Submit></div>
          </form>
        </RouteDialog>
      )}

      <div className="panel">
        {brands.length === 0
          ? <Empty title={t("Belum ada brand", "No brands yet")} />
          : (
            <table className="rt">
              <thead><tr><th>Brand</th><th>{t("Divisi", "Division")}</th><th>{t("Klien", "Client")}</th><th>{t("Kartu terverifikasi", "Verified cards")}</th>{waiting && <th>{t("Menunggu persetujuan", "Pending approval")}</th>}<th>{t("Proyek", "Projects")}</th></tr></thead>
              <tbody>
                {brands.map((b) => (
                  <tr key={b.id}>
                    <td className="m-pri"><Link href={`/brands/${b.id}`}><b>{b.name}</b></Link>{b.archived_at && <> <span className="tag dot t-gray">{t("Diarsipkan", "Archived")}</span></>}</td>
                    <td data-l={t("Divisi", "Division")} className="nl"><AgencyTag agency={b.agency} /></td>
                    <td data-l={t("Klien", "Client")} className={b.client ? "nl" : "nil"}>{b.client ?? <span className="muted">-</span>}</td>
                    <td data-l={t("Kartu terverifikasi", "Verified cards")} className="num">{b.verified}</td>
                    {waiting && <td data-l={t("Menunggu persetujuan", "Pending approval")} className="num">{b.pending ? <span className="tag dot t-orange">{b.pending}</span> : 0}</td>}
                    <td data-l={t("Proyek", "Projects")} className="num">{b.projects}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
    </>
  );
}

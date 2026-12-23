import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { AGENCIES } from "@/lib/config";
import { db } from "@/lib/db";
import { canManageBrand, clientOptions, listBrands } from "@/lib/brands";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { createBrandAction } from "./actions";
import { getT } from "@/lib/i18nServer";

export default async function BrandsPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const sp = await searchParams;
  const archived = sp.arsip === "1";
  const conn = db();
  const brands = listBrands(conn, user, { archived });
  const scope = scopeOf(user);
  const agencies = Object.entries(AGENCIES).filter(([k]) => canManageBrand(user, k));
  const clients = agencies.length ? clientOptions(conn, user) : [];

  return (
    <>
      <PageHeader title={t("Brand", "Brands")} icon="brand" color="#ff2d55" />
      <Flash searchParams={searchParams} />
      <nav className="seg" aria-label={t("Saring brand", "Filter brands")}>
        <Link href="/brands" aria-current={!archived ? "page" : undefined}>{t("Aktif", "Active")}</Link>
        <Link href="/brands?arsip=1" aria-current={archived ? "page" : undefined}>{t("Diarsipkan", "Archived")}</Link>
      </nav>

      {agencies.length > 0 && !archived && (
        <details className="disc" open={brands.length === 0}>
          <summary><Icon name="plus" />{t("Brand baru", "New brand")}</summary>
          <form className="disc-b" action={createBrandAction}>
            <div className="grid3">
              <div><label htmlFor="b-name">{t("Nama brand", "Brand name")}</label><input id="b-name" name="name" required maxLength={100} /></div>
              <div className="w6"><label htmlFor="b-ag">{t("Divisi pemilik", "Owning division")}</label>
                <select id="b-ag" name="agency" required defaultValue={scope ?? undefined}>{agencies.map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></div>
              <div className="w6"><label htmlFor="b-cl">{t("Klien (opsional)", "Client (optional)")}</label>
                <select id="b-cl" name="client_id" defaultValue=""><option value="">{t("Tanpa klien", "No client")}</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            </div>
            <p className="muted">{t("Divisi tidak dapat diubah setelah brand dibuat.", "The division cannot be changed after the brand is created.")}</p>
            <div className="actions"><Submit pendingText={t("Membuat…", "Creating…")}>{t("Buat brand", "Create brand")}</Submit></div>
          </form>
        </details>
      )}

      <div className="panel">
        {brands.length === 0
          ? <Empty title={archived ? t("Belum ada brand yang diarsipkan", "No archived brands") : t("Belum ada brand", "No brands yet")} />
          : (
            <table className="rt">
              <thead><tr><th>Brand</th><th>{t("Divisi", "Division")}</th><th>{t("Klien", "Client")}</th><th>{t("Kartu terverifikasi", "Verified cards")}</th><th>{t("Menunggu persetujuan", "Pending approval")}</th><th>{t("Proyek", "Projects")}</th></tr></thead>
              <tbody>
                {brands.map((b) => (
                  <tr key={b.id}>
                    <td className="m-pri"><Link href={`/brands/${b.id}`}><b>{b.name}</b></Link></td>
                    <td data-l={t("Divisi", "Division")} className="nl"><AgencyTag agency={b.agency} /></td>
                    <td data-l={t("Klien", "Client")} className={b.client ? "nl" : "nil"}>{b.client ?? <span className="muted">-</span>}</td>
                    <td data-l={t("Kartu terverifikasi", "Verified cards")} className="num">{b.verified}</td>
                    <td data-l={t("Menunggu persetujuan", "Pending approval")} className="num">{b.pending ? <span className="tag dot t-orange">{b.pending}</span> : 0}</td>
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

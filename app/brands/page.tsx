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

export default async function BrandsPage({ searchParams }: { searchParams: SearchParams }) {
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
      <PageHeader title="Brand" icon="brand" color="#ff2d55" />
      <Flash searchParams={searchParams} />
      <nav className="seg" aria-label="Saring brand">
        <Link href="/brands" aria-current={!archived ? "page" : undefined}>Aktif</Link>
        <Link href="/brands?arsip=1" aria-current={archived ? "page" : undefined}>Diarsipkan</Link>
      </nav>

      {agencies.length > 0 && !archived && (
        <details className="disc" open={brands.length === 0}>
          <summary><Icon name="plus" />Brand baru</summary>
          <form className="disc-b" action={createBrandAction}>
            <div className="grid3">
              <div><label htmlFor="b-name">Nama brand</label><input id="b-name" name="name" required maxLength={100} /></div>
              <div><label htmlFor="b-ag">Divisi pemilik</label>
                <select id="b-ag" name="agency" required defaultValue={scope ?? undefined}>{agencies.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
              <div><label htmlFor="b-cl">Klien (opsional)</label>
                <select id="b-cl" name="client_id" defaultValue=""><option value="">Tanpa klien</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            </div>
            <p className="muted">Divisi nggak bisa diganti setelah dibuat.</p>
            <div className="actions"><Submit pendingText="Membuat…">Bikin brand</Submit></div>
          </form>
        </details>
      )}

      <div className="panel">
        {brands.length === 0
          ? <Empty title={archived ? "Belum ada brand yang diarsip" : "Belum ada brand"} />
          : (
            <table className="rt">
              <thead><tr><th>Brand</th><th>Divisi</th><th>Klien</th><th>Kartu resmi</th><th>Nunggu approval</th><th>Proyek</th></tr></thead>
              <tbody>
                {brands.map((b) => (
                  <tr key={b.id}>
                    <td className="m-pri"><Link href={`/brands/${b.id}`}><b>{b.name}</b></Link></td>
                    <td data-l="Divisi" className="nl"><AgencyTag agency={b.agency} /></td>
                    <td data-l="Klien" className={b.client ? "nl" : "nil"}>{b.client ?? <span className="muted">-</span>}</td>
                    <td data-l="Kartu resmi" className="num">{b.verified}</td>
                    <td data-l="Nunggu approval" className="num">{b.pending ? <span className="tag dot t-orange">{b.pending}</span> : 0}</td>
                    <td data-l="Proyek" className="num">{b.projects}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
    </>
  );
}

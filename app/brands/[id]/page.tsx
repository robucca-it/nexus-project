import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { PROJECT_STATUSES, isKey } from "@/lib/config";
import { db } from "@/lib/db";
import {
  BRAND_CATEGORIES,
  CORE_CATEGORIES,
  brandProjects,
  canManageBrand,
  clientOptions,
  completeness,
  getBrand,
  linkableProjects,
  listEntries,
  type Actor,
  type Entry,
} from "@/lib/brands";
import { BRIEF_LIMITS } from "@/lib/briefFiles";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader, StatusTag } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { CardForm, FillRow } from "../CardForm";
import { DocCards } from "../DocCards";
import { EntryTag, FORM_SOURCES } from "../ui";
import { archiveBrandAction, setProjectBrandAction, updateBrandAction } from "../actions";

const categoryLabel = (k: string) => BRAND_CATEGORIES[k]?.label ?? k;

export default async function BrandPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const id = Number((await params).id);
  // Tab lama: usulan pindah ke menu Persetujuan (tautan di chat lama masih menunjuk ke sini).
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
  const c = completeness(entries);
  const pending = active ? entries.filter((e) => e.status === "draf" || e.status === "menunggu").length : 0;
  const base = `/brands/${brand.id}`;

  return (
    <>
      <PageHeader wide back={{ href: "/brands", label: "Brand" }} title={brand.name}
        sub={<>
          <AgencyTag agency={brand.agency} />
          {brand.client && <span className="d-only">{brand.client}</span>}
          {!active && <span className="tag dot t-gray">Diarsipkan</span>}
          <span className="num">{c.filled} dari {c.total} kartu <span className="d-only">inti </span>resmi</span>
          {pending > 0 && (manage ? <Link href="/persetujuan" className="num">{pending} menunggu</Link> : <span className="num">{pending} menunggu</span>)}
        </>}>
        {manage && !editing && <Link href={`${base}?edit=1`} className="btn ghost small">Edit brand</Link>}
      </PageHeader>
      <Flash searchParams={searchParams} />
      {!active && <div className="alert note">Brand ini diarsip. AI nggak baca dan isinya terkunci.</div>}

      {editing && (
        <div className="panel">
          <div className="ph2"><h2>Edit brand</h2><Link href={base}>Tutup</Link></div>
          <form action={updateBrandAction} key={`${brand.name}|${brand.client_id}`}>
            <input type="hidden" name="brand_id" value={brand.id} />
            <div className="grid2">
              <div><label htmlFor="s-name">Nama brand</label><input id="s-name" name="name" required maxLength={100} defaultValue={brand.name} /></div>
              <div><label htmlFor="s-cl">Klien</label>
                <select id="s-cl" name="client_id" defaultValue={brand.client_id ?? ""}>
                  <option value="">Tanpa klien</option>{clientOptions(conn, user).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select></div>
            </div>
            <div className="actions"><Submit pendingText="Menyimpan…">Simpan</Submit></div>
          </form>
          <form action={archiveBrandAction} className="actions">
            <input type="hidden" name="brand_id" value={brand.id} /><input type="hidden" name="archived" value={active ? "1" : "0"} />
            {active
              ? <Submit className="ghost danger" pendingText="Mengarsipkan…" confirmText={`Arsipkan "${brand.name}"? AI nggak akan baca lagi, tapi bisa diaktifkan lagi.`}>Arsipkan brand</Submit>
              : <Submit pendingText="Mengaktifkan…">Aktifkan lagi</Submit>}
          </form>
        </div>
      )}

      <nav className="seg" aria-label="Bagian brand">
        <Link href={base} aria-current={projectTab ? undefined : "page"}>Pengetahuan</Link>
        <Link href={`${base}?tab=proyek`} aria-current={projectTab ? "page" : undefined}>Proyek{projects.length > 0 ? ` (${projects.length})` : ""}</Link>
      </nav>

      {projectTab
        ? <Projects user={user} brandId={brand.id} active={active} projects={projects} />
        : <Knowledge brandId={brand.id} entries={entries} active={active} manage={manage} />}
    </>
  );
}

function Knowledge({ brandId, entries, active, manage }: { brandId: number; entries: Entry[]; active: boolean; manage: boolean }) {
  const live = entries.filter((e) => e.status !== "arsip");
  const archived = entries.filter((e) => e.status === "arsip");
  const form = { brandId, canPublish: manage, sources: FORM_SOURCES };
  const optional = Object.keys(BRAND_CATEGORIES).filter((k) => !CORE_CATEGORIES.includes(k));
  const others = live
    .filter((e) => !CORE_CATEGORIES.includes(e.category))
    .sort((a, b) => optional.indexOf(a.category) - optional.indexOf(b.category));
  const pair = (k: string): [string, string] => [k, categoryLabel(k)];
  return (
    <>
      {active && (
        <details className="disc bm-dok" key={`dok${entries.length}`}>
          <summary><Icon name="upload" />Isi dari dokumen</summary>
          <div className="disc-b"><DocCards brandId={brandId} done={manage ? "/persetujuan" : `/brands/${brandId}`} limits={BRIEF_LIMITS} /></div>
        </details>
      )}
      <div className="panel">
        <div className="bm-list">
          {CORE_CATEGORIES.map((k) => {
            const items = live.filter((e) => e.category === k);
            if (items.length) return items.map((e) => <Card key={e.id} e={e} brandId={brandId} editable={active} />);
            const { label, hint } = BRAND_CATEGORIES[k];
            return (
              <div key={k} className="bm-item">
                {active
                  ? <FillRow label={label}><CardForm {...form} category={{ key: k, label, hint }} /></FillRow>
                  : <div className="bm-h"><b>{label}</b><span className="muted">Kosong</span></div>}
              </div>
            );
          })}
        </div>
      </div>
      {others.length > 0 && (
        <div className="panel">
          <div className="ph2"><h2>Kartu lain</h2><span className="muted num">{others.length} kartu</span></div>
          <div className="bm-list">{others.map((e) => <Card key={e.id} e={e} brandId={brandId} editable={active} />)}</div>
        </div>
      )}
      {active && (
        // key: setelah kartu tersimpan, form tertutup dan kosong lagi.
        <details className="disc" key={entries.length}>
          <summary><Icon name="plus" />Tambah kartu</summary>
          <div className="disc-b">
            <CardForm {...form} groups={[{ label: "Opsional", items: optional.map(pair) }, { label: "Inti", items: CORE_CATEGORIES.map(pair) }]} />
          </div>
        </details>
      )}
      {archived.length > 0 && (
        <details className="disc chev">
          <summary><Icon name="chevron" />Diarsipkan<span className="muted">{archived.length} kartu</span></summary>
          <div className="disc-b"><div className="bm-list">{archived.map((e) => <Card key={e.id} e={e} brandId={brandId} editable={false} />)}</div></div>
        </details>
      )}
    </>
  );
}

/** Satu kartu di daftar. Isinya = yang dibaca AI bila ada versi resmi; selain itu versi terbarunya. */
function Card({ e, brandId, editable }: { e: Entry; brandId: number; editable: boolean }) {
  const shown = e.verified && e.status !== "ditolak" ? e.verified : e.head;
  const label = categoryLabel(e.category);
  const href = `/brands/${brandId}/kartu/${e.id}`;
  return (
    <div className="bm-item">
      <div className="bm-h">
        {shown.title !== label && <span className="muted">{label}</span>}
        <Link href={href}><b>{shown.title}</b></Link>
        <EntryTag status={e.status} />
        {editable && <Link href={`${href}?edit=1`} className="btn ghost small bm-edit" aria-label={`Edit ${shown.title}`}>Edit</Link>}
      </div>
      <p className="bm-body bm-clip">{shown.body}</p>
    </div>
  );
}

function Projects({ user, brandId, active, projects }: { user: Actor; brandId: number; active: boolean; projects: ReturnType<typeof brandProjects> }) {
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
          <label htmlFor="l-p" className="sr">Proyek</label>
          <select id="l-p" name="project_id" required defaultValue="">
            <option value="" disabled>Pilih proyek</option>
            {options.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.title}</option>)}
          </select>
          <Submit className="small" pendingText="Menghubungkan…">Hubungkan</Submit>
        </form>
      )}
      {projects.length === 0 ? <Empty title="Belum ada proyek" /> : (
        <table className="rt">
          <thead><tr><th>Proyek</th><th>Status</th><th /></tr></thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.id}>
                <td className="m-pri"><Link href={`/projects/${p.id}`}><b>{p.title}</b></Link> <span className="muted num">{p.code}</span></td>
                <td data-l="Status" className="nl"><StatusTag status={p.status} label={isKey(PROJECT_STATUSES, p.status) ? PROJECT_STATUSES[p.status] : p.status} /></td>
                <td>
                  <form action={setProjectBrandAction}>
                    <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="brand_id" value="" />{back}
                    <Submit className="small ghost" pendingText="Melepas…" confirmText={`Lepas "${p.title}" dari brand ini?`}>Lepas</Submit>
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

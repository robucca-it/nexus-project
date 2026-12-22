import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { PROJECT_STATUSES, isKey } from "@/lib/config";
import { db } from "@/lib/db";
import {
  BRAND_CATEGORIES,
  BRAND_GROUPS,
  brandProjects,
  canManageBrand,
  clientOptions,
  completeness,
  getBrand,
  linkableProjects,
  listEntries,
  pendingRevisions,
  type Entry,
} from "@/lib/brands";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader, StatusTag } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { EntryTag, RevisionMeta, SourceFields } from "../ui";
import {
  archiveBrandAction, createEntryAction, decideRevisionAction, setProjectBrandAction, updateBrandAction,
} from "../actions";

const TABS = { ringkasan: "Ringkasan", pengetahuan: "Pengetahuan", usulan: "Usulan memori", proyek: "Proyek", pengaturan: "Pengaturan" } as const;
type Tab = keyof typeof TABS;

const categoryLabel = (k: string) => BRAND_CATEGORIES[k]?.label ?? k;

export default async function BrandPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const id = Number((await params).id);
  const conn = db();
  const brand = Number.isSafeInteger(id) ? getBrand(conn, user, id) : null;
  if (!brand) notFound();
  const tab: Tab = isKey(TABS, sp.tab) ? sp.tab : "ringkasan";
  const manage = canManageBrand(user, brand.agency);
  const active = !brand.archived_at;
  const entries = listEntries(conn, user, brand.id);
  const pending = pendingRevisions(conn, user, brand.id);
  const projects = brandProjects(conn, user, brand.id);

  return (
    <>
      <PageHeader back={{ href: "/brands", label: "Brand" }} title={brand.name}
        sub={<><AgencyTag agency={brand.agency} />{brand.client && <span>{brand.client}</span>}{!active && <span className="tag dot t-gray">Diarsipkan</span>}</>} />
      <Flash searchParams={searchParams} />
      {!active && <div className="alert note">Brand ini diarsip. AI nggak baca dan isinya terkunci.</div>}
      <nav className="seg" aria-label="Bagian brand">
        {Object.entries(TABS).map(([k, v]) => (
          <Link key={k} href={`/brands/${brand.id}${k === "ringkasan" ? "" : `?tab=${k}`}`} aria-current={tab === k ? "page" : undefined}>
            {v}{k === "usulan" && pending.length > 0 ? ` (${pending.length})` : ""}
          </Link>
        ))}
      </nav>

      {tab === "ringkasan" && <Summary brandId={brand.id} entries={entries} pending={pending.length} projects={projects.length} />}

      {tab === "pengetahuan" && (
        <>
          {active && (
            <details className="disc" open={entries.length === 0}>
              <summary><Icon name="plus" />Kartu baru</summary>
              <form className="disc-b" action={createEntryAction}>
                <input type="hidden" name="brand_id" value={brand.id} />
                <div className="grid2">
                  <div><label htmlFor="e-cat">Kategori</label>
                    <select id="e-cat" name="category" required defaultValue="">
                      <option value="" disabled>Pilih kategori</option>
                      {Object.entries(BRAND_GROUPS).map(([g, gl]) => (
                        <optgroup key={g} label={gl}>
                          {Object.entries(BRAND_CATEGORIES).filter(([, c]) => c.group === g).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
                        </optgroup>
                      ))}
                    </select></div>
                  <div><label htmlFor="e-title">Judul</label><input id="e-title" name="title" required maxLength={200} /></div>
                </div>
                <label htmlFor="e-body">Isi</label>
                <textarea id="e-body" name="body" required maxLength={8000} rows={6} />
                <SourceFields />
                <div className="actions"><Submit pendingText="Menyimpan…">Simpan draf</Submit></div>
              </form>
            </details>
          )}
          <Knowledge brandId={brand.id} entries={entries} />
        </>
      )}

      {tab === "usulan" && (
        <div className="panel">
          <div className="ph2"><h2>Usulan memori</h2>{pending.length > 0 && <span className="muted num">{pending.length} nunggu</span>}</div>
          {pending.length === 0 ? <Empty title="Nggak ada usulan baru" /> : (
            <ul className="bm-list">
              {pending.map((p) => (
                <li key={p.id} className="bm-item">
                  <div className="bm-h">
                    <span className="muted">{categoryLabel(p.category)}</span>
                    <Link href={`/brands/${brand.id}/kartu/${p.entry_id}`}><b>{p.title}</b></Link>
                    {p.ai_generated ? <span className="tag ai" title="Dari AI, cek dulu">AI</span> : null}
                    <span className="tag dot t-orange">{p.current ? "Perubahan" : "Kartu baru"}</span>
                  </div>
                  <div className={p.current ? "grid2 bm-cmp" : undefined}>
                    {p.current && (
                      <div><span className="muted">Versi resmi</span><p className="bm-body">{p.current.body}</p></div>
                    )}
                    <div>{p.current && <span className="muted">Usulan</span>}<p className="bm-body">{p.body}</p></div>
                  </div>
                  <RevisionMeta r={p} />
                  {manage && active && (
                    <form action={decideRevisionAction} className="actions">
                      <input type="hidden" name="brand_id" value={brand.id} />
                      <input type="hidden" name="revision_id" value={p.id} />
                      <Submit name="decision" value="setujui" className="small" pendingText="Menyetujui…"><Icon name="check" />Setujui</Submit>
                      <Submit name="decision" value="tolak" className="small ghost" pendingText="Menolak…">Tolak</Submit>
                      <Link href={`/brands/${brand.id}/kartu/${p.entry_id}`} className="btn ghost small">Edit dulu</Link>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === "proyek" && (
        <div className="panel">
          <div className="ph2"><h2>Proyek</h2>{projects.length > 0 && <span className="muted num">{projects.length} proyek</span>}</div>
          {active && <LinkForm brandId={brand.id} options={linkableProjects(conn, user, brand.id)} />}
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
                        <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="brand_id" value="" />
                        <input type="hidden" name="from" value="brand" /><input type="hidden" name="from_brand_id" value={brand.id} /><input type="hidden" name="tab" value="proyek" />
                        <Submit className="small ghost" pendingText="Melepas…" confirmText={`Lepas "${p.title}" dari brand ini?`}>Lepas</Submit>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === "pengaturan" && (
        <div className="panel">
          <div className="ph2"><h2>Pengaturan</h2></div>
          {!manage ? <p className="muted">Hanya admin divisi {brand.agency} yang bisa mengubah nama, klien, atau mengarsipkan brand ini.</p> : (
            <>
              <form action={updateBrandAction} key={`${brand.name}|${brand.client_id}`}>
                <input type="hidden" name="brand_id" value={brand.id} />
                <div className="grid2">
                  <div><label htmlFor="s-name">Nama brand</label><input id="s-name" name="name" required maxLength={100} defaultValue={brand.name} /></div>
                  <div><label htmlFor="s-cl">Klien</label>
                    <select id="s-cl" name="client_id" defaultValue={brand.client_id ?? ""}>
                      <option value="">Tanpa klien</option>{clientOptions(conn, user).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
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
            </>
          )}
        </div>
      )}
    </>
  );
}

function Summary({ brandId, entries, pending, projects }: { brandId: number; entries: Entry[]; pending: number; projects: number }) {
  const c = completeness(entries);
  return (
    <>
      <div className="panel">
        <dl className="facts">
          <div><dt>Kategori terisi</dt><dd className="num">{c.filled} dari {c.total}</dd></div>
          <div><dt>Kartu resmi</dt><dd className="num">{entries.filter((e) => e.verified && e.status !== "arsip").length}</dd></div>
          <div><dt>Nunggu approval</dt><dd className="num">{pending ? <Link href={`/brands/${brandId}?tab=usulan`}>{pending}</Link> : 0}</dd></div>
          <div><dt>Proyek terhubung</dt><dd className="num">{projects}</dd></div>
        </dl>
      </div>
      <div className="panel">
        <div className="ph2"><h2>Masih kosong</h2></div>
        {c.missing.length === 0 ? <p className="muted">Semua kategori udah terisi.</p> : (
          <>
            <ul className="bm-miss">{c.missing.map((k) => <li key={k}>{categoryLabel(k)}</li>)}</ul>
            <div className="actions"><Link href={`/brands/${brandId}?tab=pengetahuan`} className="btn ghost">Isi sekarang</Link></div>
          </>
        )}
      </div>
    </>
  );
}

function Knowledge({ brandId, entries }: { brandId: number; entries: Entry[] }) {
  if (entries.length === 0) return <div className="panel"><Empty title="Belum ada kartu" /></div>;
  const live = entries.filter((e) => e.status !== "arsip");
  const archived = entries.filter((e) => e.status === "arsip");
  const card = (e: Entry) => {
    // Yang ditampilkan = yang dibaca AI bila ada versi resmi; draf/ditolak menampilkan isinya sendiri.
    const shown = e.verified && e.status !== "ditolak" ? e.verified : e.head;
    return (
      <li key={e.id} className="bm-item">
        <div className="bm-h">
          <span className="muted">{categoryLabel(e.category)}</span>
          <Link href={`/brands/${brandId}/kartu/${e.id}`}><b>{shown.title}</b></Link>
          <EntryTag status={e.status} />
        </div>
        <p className="bm-body bm-clip">{shown.body}</p>
        <RevisionMeta r={shown} />
      </li>
    );
  };
  return (
    <>
      {Object.entries(BRAND_GROUPS).map(([g, gl]) => {
        const items = live.filter((e) => BRAND_CATEGORIES[e.category]?.group === g);
        if (!items.length) return null;
        return <div key={g} className="panel"><div className="ph2"><h2>{gl}</h2><span className="muted num">{items.length} kartu</span></div><ul className="bm-list">{items.map(card)}</ul></div>;
      })}
      {archived.length > 0 && (
        <details className="disc chev">
          <summary><Icon name="chevron" />Diarsipkan<span className="muted">{archived.length} kartu</span></summary>
          <div className="disc-b"><ul className="bm-list">{archived.map(card)}</ul></div>
        </details>
      )}
    </>
  );
}

function LinkForm({ brandId, options }: { brandId: number; options: { id: number; code: string; title: string }[] }) {
  if (options.length === 0) return <p className="muted">Nggak ada proyek yang bisa dihubungkan.</p>;
  return (
    <form action={setProjectBrandAction} className="bm-link">
      <input type="hidden" name="brand_id" value={brandId} />
      <input type="hidden" name="from" value="brand" /><input type="hidden" name="from_brand_id" value={brandId} /><input type="hidden" name="tab" value="proyek" />
      <label htmlFor="l-p" className="sr">Proyek</label>
      <select id="l-p" name="project_id" required defaultValue="">
        <option value="" disabled>Pilih proyek</option>
        {options.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.title}</option>)}
      </select>
      <Submit className="small" pendingText="Menghubungkan…">Hubungkan</Submit>
    </form>
  );
}


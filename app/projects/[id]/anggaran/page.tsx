import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { MAX_UNIT_PRICE, fmtQty, fmtRp, getRab, listPurchases, qtyInput, rabSnap, type Purchase } from "@/lib/budget";
import { PURCHASE_STATUSES, isKey } from "@/lib/config";
import { db } from "@/lib/db";
import { fmtDate, todayWIB } from "@/lib/util";
import { AgencyTag, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader, StatusTag } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { addSection, aiPurchaseDraft, aiRabDraft, removeItem, removePurchase, removeSection, savePurchaseAction, saveSection } from "./actions";

type Proj = { id: number; code: string; agency: string; title: string; client: string };
type Member = { id: number; name: string };

// Batas di form sama dengan batas di lib/budget.ts; server tetap memeriksa ulang.
const QTY = { type: "number", min: 0, max: 9999999.999, step: 0.001, inputMode: "decimal" } as const;
const PRICE = { type: "number", min: 0, max: MAX_UNIT_PRICE, step: 1, inputMode: "numeric" } as const;

function PurchaseFields({ r, users, n }: { r: Purchase | null; users: Member[]; n: string }) {
  return (
    <div className="grid3">
        <div><label htmlFor={`pi${n}`}>Barang atau jasa</label><input id={`pi${n}`} name="item" defaultValue={r?.item ?? ""} required maxLength={200} /></div>
        <div><label htmlFor={`ps${n}`}>Spesifikasi</label><input id={`ps${n}`} name="spec" defaultValue={r?.spec ?? ""} maxLength={500} /></div>
        <div><label htmlFor={`pv${n}`}>Vendor</label><input id={`pv${n}`} name="vendor" defaultValue={r?.vendor ?? ""} maxLength={120} /></div>
        <div><label htmlFor={`pq${n}`}>Jumlah</label><input id={`pq${n}`} name="qty" defaultValue={qtyInput(r?.qty_milli ?? null)} {...QTY} /></div>
        <div><label htmlFor={`pu${n}`}>Satuan</label><input id={`pu${n}`} name="unit" defaultValue={r?.unit ?? ""} maxLength={20} /></div>
        <div><label htmlFor={`pp${n}`}>Harga satuan (Rp)</label><input id={`pp${n}`} name="price" defaultValue={r?.unit_price ?? ""} {...PRICE} /></div>
        <div><label htmlFor={`pd${n}`}>Dibutuhkan tanggal</label><input id={`pd${n}`} type="date" name="needed_by" defaultValue={r?.needed_by ?? ""} /></div>
        <div><label htmlFor={`pc${n}`}>PIC</label>
          <select id={`pc${n}`} name="pic_id" defaultValue={r?.pic_id ?? ""}><option value="">Tanpa PIC</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
        <div><label htmlFor={`pt${n}`}>Status</label>
          <select id={`pt${n}`} name="status" defaultValue={r?.status ?? "rencana"}>{Object.entries(PURCHASE_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
    </div>
  );
}

export default async function BudgetPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as Proj | undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) notFound();
  const tab = sp.tab === "pembelian" ? "pembelian" : "rab";
  const rab = getRab(conn, p.id);
  const pur = listPurchases(conn, p.id);
  const users = conn.prepare("SELECT id, name FROM users WHERE agency IN (?, 'ALL') ORDER BY name").all(p.agency) as Member[];
  const today = todayWIB();
  const base = `/projects/${p.id}/anggaran`;

  // Pesan hasil aksi ditampilkan di dekat yang baru diubah (`at` = id elemen), bukan di atas
  // halaman, supaya tetap terlihat setelah halaman digulir ke sana.
  const err = typeof sp.err === "string" ? sp.err : null;
  const ok = typeof sp.ok === "string" ? sp.ok : null;
  const alert = (err || ok) ? <div className={`alert ${err ? "err" : "ok"}`} role="status">{err ?? ok}</div> : null;
  const at = typeof sp.at === "string" ? sp.at : null;
  const known = at !== null && (tab === "rab" ? rab.sections.some((s) => `s${s.id}` === at) : at === "baru" || pur.rows.some((r) => `p${r.id}` === at));
  const here = (elId: string) => (known && at === elId ? alert : null);

  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title="Anggaran"
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>}>
        {rab.items > 0 && <Link className="btn ghost small" href={`${base}/cetak`}>Cetak RAB</Link>}
      </PageHeader>
      {!known && alert}

      <div className="panel">
        <dl className="facts">
          <div><dt>Total RAB</dt><dd className="num">{fmtRp(rab.total)}</dd></div>
          <div><dt>Total pembelian</dt><dd className="num">{fmtRp(pur.total)}</dd></div>
          <div><dt>Pembelian sudah diterima</dt><dd className="num">{fmtRp(pur.received)}</dd></div>
          <div><dt>Baris belum lengkap</dt><dd className="num">{rab.incomplete} RAB · {pur.incomplete} pembelian</dd></div>
        </dl>
        <p className="muted bnote">Semua angka diisi tim; jumlah dan total dihitung otomatis dari volume kali harga satuan. Baris yang volume atau harganya kosong belum ikut dijumlahkan. Pembelian berstatus batal tidak dihitung.</p>
      </div>

      <nav className="seg" aria-label="Bagian anggaran">
        <Link href={base} aria-current={tab === "rab" ? "page" : undefined}>RAB</Link>
        <Link href={`${base}?tab=pembelian`} aria-current={tab === "pembelian" ? "page" : undefined}>Pembelian{pur.rows.length > 0 ? ` (${pur.rows.length})` : ""}</Link>
      </nav>

      {tab === "rab" ? (
        <>
          {rab.sections.length === 0 && (
            <div className="panel">
              <div className="ph2">
                <h2>RAB</h2>
                <form action={aiRabDraft}>
                  <input type="hidden" name="project_id" value={p.id} />
                  <Submit className="ai small" pendingText="AI menyusun kerangka"><Icon name="sparkle" />Draf kerangka dari scope</Submit>
                </form>
              </div>
              <Empty title="RAB masih kosong">Tambah kelompok pekerjaan di bawah, atau minta AI menyusun kerangka dari scope proyek. AI hanya menulis kelompok, uraian, dan satuan. Volume dan harga tetap diisi tim.</Empty>
            </div>
          )}
          {rab.sections.map((s) => (
            <section className="panel" id={`s${s.id}`} key={s.id}>
              {here(`s${s.id}`)}
              {/* key: pasang ulang form bila isi kelompok berubah, supaya kolom menampilkan nilai yang tersimpan. */}
              <form action={saveSection} key={`${s.name}|${s.items.map(rabSnap).join("|")}`}>
                <input type="hidden" name="project_id" value={p.id} />
                <input type="hidden" name="section_id" value={s.id} />
                <div className="ph2 bhead">
                  <input className="bname" name="name" defaultValue={s.name} required maxLength={120} aria-label="Nama kelompok pekerjaan" />
                  <span className="num bsub"><span className="muted">Subtotal</span> {fmtRp(s.subtotal)}</span>
                </div>
                <div className="brow head" aria-hidden="true"><span>Uraian pekerjaan</span><span>Satuan</span><span>Volume</span><span>Harga satuan (Rp)</span><span>Jumlah</span><span /></div>
                {s.items.map((i) => (
                  <div className="brow" key={i.id}>
                    <input type="hidden" name={`w_${i.id}`} value={rabSnap(i)} />
                    <span className="bd">
                      <input name={`d_${i.id}`} defaultValue={i.description} required maxLength={300} aria-label="Uraian pekerjaan" />
                      {i.ai_generated ? <span className="tag ai" title="Baris ini dari draf AI. Periksa sebelum dipakai.">AI</span> : null}
                    </span>
                    <input name={`u_${i.id}`} defaultValue={i.unit ?? ""} maxLength={20} placeholder="Satuan" aria-label={`Satuan: ${i.description}`} />
                    <input name={`q_${i.id}`} defaultValue={qtyInput(i.qty_milli)} {...QTY} placeholder="Volume" aria-label={`Volume: ${i.description}`} />
                    <input name={`p_${i.id}`} defaultValue={i.unit_price ?? ""} {...PRICE} placeholder="Harga satuan" aria-label={`Harga satuan: ${i.description}`} />
                    <span className="num bt">{i.total === null ? <span className="muted">belum lengkap</span> : fmtRp(i.total)}</span>
                    <Submit formAction={removeItem.bind(null, i.id)} formNoValidate className="ib danger del" aria-label={`Hapus baris: ${i.description}`} title="Hapus baris"
                      confirmText={`Hapus baris "${i.description}"? Perubahan lain di kelompok ini yang belum disimpan ikut hilang.`}><Icon name="trash" /></Submit>
                  </div>
                ))}
                <div className="brow add">
                  <span className="bd"><input name="d_new" maxLength={300} placeholder="Baris baru: uraian pekerjaan" aria-label="Uraian baris baru" /></span>
                  <input name="u_new" maxLength={20} placeholder="Satuan" aria-label="Satuan baris baru" />
                  <input name="q_new" {...QTY} placeholder="Volume" aria-label="Volume baris baru" />
                  <input name="p_new" {...PRICE} placeholder="Harga satuan" aria-label="Harga satuan baris baru" />
                  <span /><span />
                </div>
                <div className="actions">
                  <Submit pendingText="Menyimpan">Simpan kelompok ini</Submit>
                  <Submit className="small danger" formAction={removeSection} formNoValidate
                    confirmText={`Hapus kelompok "${s.name}" beserta ${s.items.length} barisnya? Tindakan ini tidak bisa dibatalkan.`}>Hapus kelompok</Submit>
                  <span className="muted">Harga ditulis angka saja, tanpa pemisah ribuan.</span>
                </div>
              </form>
            </section>
          ))}
          <div className="panel">
            {rab.sections.length > 0 && <div className="btotal"><span>Total RAB</span><b className="num">{fmtRp(rab.total)}</b></div>}
            <form action={addSection} className="row">
              <input type="hidden" name="project_id" value={p.id} />
              <input name="name" required maxLength={120} placeholder="Kelompok pekerjaan baru, mis. Pekerjaan persiapan" aria-label="Nama kelompok pekerjaan baru" style={{ flex: "1 1 260px", width: "auto" }} />
              <Submit className="small" pendingText="Menambah"><Icon name="plus" />Tambah kelompok</Submit>
            </form>
            <p className="muted bnote">Total di sini hanya penjumlahan baris. Pajak, jasa, dan pembulatan belum diatur karena templat RAB dari klien belum ada.</p>
          </div>
        </>
      ) : (
        <>
          <div className="panel">
            <div className="ph2">
              <h2>Daftar pembelian</h2>
              {pur.rows.length === 0 && (
                <form action={aiPurchaseDraft}>
                  <input type="hidden" name="project_id" value={p.id} />
                  <Submit className="ai small" pendingText="AI menyusun daftar"><Icon name="sparkle" />Draf daftar dari scope</Submit>
                </form>
              )}
            </div>
            {pur.rows.length === 0 ? (
              <Empty title="Belum ada pembelian">Tambah barang atau jasa di bawah, atau minta AI menyusun daftar periksa dari scope proyek. AI hanya menulis nama, spesifikasi, dan satuan. Jumlah, harga, dan vendor tetap diisi tim.</Empty>
            ) : pur.rows.map((r) => {
              const late = !!r.needed_by && r.needed_by < today && (r.status === "rencana" || r.status === "dipesan");
              return (
                <details className={`item pitem${r.status === "batal" ? " off" : ""}`} id={`p${r.id}`} key={r.id} open={at === `p${r.id}` || undefined}>
                  <summary>
                    <span className="grow"><b>{r.item}</b> {r.ai_generated ? <span className="tag ai" title="Dari draf AI. Periksa sebelum dipakai.">AI</span> : null}
                      {(r.spec || r.vendor || r.pic) && <span className="muted pmeta">{[r.spec, r.vendor, r.pic && `PIC ${r.pic}`].filter(Boolean).join(" · ")}</span>}</span>
                    <span className="num">{r.qty_milli === null ? "" : `${fmtQty(r.qty_milli)} ${r.unit ?? ""}`}</span>
                    <span className="num ptotal">{r.total === null ? <span className="muted">belum lengkap</span> : fmtRp(r.total)}</span>
                    {r.needed_by && <span className={`num${late ? " overdue" : " muted"}`}>{fmtDate(r.needed_by, r.needed_by.slice(0, 4) !== today.slice(0, 4))}{late ? " · lewat" : ""}</span>}
                    <StatusTag status={r.status} label={isKey(PURCHASE_STATUSES, r.status) ? PURCHASE_STATUSES[r.status] : r.status} />
                  </summary>
                  <div className="body flat">
                    {here(`p${r.id}`)}
                    <form action={savePurchaseAction} key={`${r.item}|${r.spec}|${r.vendor}|${r.unit}|${r.qty_milli}|${r.unit_price}|${r.needed_by}|${r.pic_id}|${r.status}`}>
                      <input type="hidden" name="project_id" value={p.id} />
                      <input type="hidden" name="id" value={r.id} />
                      <PurchaseFields r={r} users={users} n={String(r.id)} />
                      <div className="actions">
                        <Submit className="small" pendingText="Menyimpan">Simpan</Submit>
                        <Submit className="small danger" formAction={removePurchase} formNoValidate confirmText={`Hapus pembelian "${r.item}"? Tindakan ini tidak bisa dibatalkan.`}>Hapus</Submit>
                      </div>
                    </form>
                  </div>
                </details>
              );
            })}
          </div>
          <details className="disc" id="baru" open={pur.rows.length === 0 || at === "baru" || undefined}>
            <summary><Icon name="plus" />Tambah pembelian</summary>
            <div className="disc-b">
              {here("baru")}
              <form action={savePurchaseAction}>
                <input type="hidden" name="project_id" value={p.id} />
                <PurchaseFields r={null} users={users} n="baru" />
                <div className="actions"><Submit pendingText="Menambah">Tambah pembelian</Submit></div>
              </form>
              <p className="muted bnote">Status pembelian di sini masih sementara (direncanakan, dipesan, diterima, batal) sampai alur pembelian dari klien diterima.</p>
            </div>
          </details>
        </>
      )}
    </>
  );
}

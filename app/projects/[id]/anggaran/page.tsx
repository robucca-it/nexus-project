import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { MAX_UNIT_PRICE, fmtQty, fmtRp, getRab, listPurchases, qtyInput, rabSnap, type Purchase } from "@/lib/budget";
import { PURCHASE_STATUSES, isKey } from "@/lib/config";
import { db } from "@/lib/db";
import { todayWIB } from "@/lib/util";
import { AgencyTag, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader, StatusTag } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { AskAssistant } from "@/lib/ui/AskAssistant";
import { addSection, removeItem, removePurchase, removeSection, savePurchaseAction, saveSection } from "./actions";
import { FeatureSwitch } from "@/lib/ui/FeatureSwitch";
import { getT } from "@/lib/i18nServer";
import { plural } from "@/lib/i18n";

type Proj = { id: number; code: string; agency: string; title: string; client: string };
type Member = { id: number; name: string };

// Batas di form sama dengan batas di lib/budget.ts; server tetap memeriksa ulang.
const QTY = { type: "number", min: 0, max: 9999999.999, step: 0.001, inputMode: "decimal" } as const;
const PRICE = { type: "number", min: 0, max: MAX_UNIT_PRICE, step: 1, inputMode: "numeric" } as const;

async function PurchaseFields({ r, users, n }: { r: Purchase | null; users: Member[]; n: string }) {
  const t = await getT();
  return (
    <div className="grid3">
        <div><label htmlFor={`pi${n}`}>{t("Barang atau jasa", "Goods or services")}</label><input id={`pi${n}`} name="item" defaultValue={r?.item ?? ""} required maxLength={200} /></div>
        <div><label htmlFor={`ps${n}`}>{t("Spesifikasi", "Specifications")}</label><input id={`ps${n}`} name="spec" defaultValue={r?.spec ?? ""} maxLength={500} /></div>
        <div><label htmlFor={`pv${n}`}>Vendor</label><input id={`pv${n}`} name="vendor" defaultValue={r?.vendor ?? ""} maxLength={120} /></div>
        <div className="w3"><label htmlFor={`pq${n}`}>{t("Jumlah", "Quantity")}</label><input id={`pq${n}`} name="qty" defaultValue={qtyInput(r?.qty_milli ?? null)} {...QTY} /></div>
        <div className="w3"><label htmlFor={`pu${n}`}>{t("Satuan", "Unit")}</label><input id={`pu${n}`} name="unit" defaultValue={r?.unit ?? ""} maxLength={20} /></div>
        <div className="w6"><label htmlFor={`pp${n}`}>{t("Harga satuan (Rp)", "Unit price (Rp)")}</label><input id={`pp${n}`} name="price" defaultValue={r?.unit_price ?? ""} {...PRICE} /></div>
        <div className="w6"><label htmlFor={`pd${n}`}>{t("Tanggal dibutuhkan", "Required by")}</label><input id={`pd${n}`} type="date" name="needed_by" defaultValue={r?.needed_by ?? ""} /></div>
        <div className="w6"><label htmlFor={`pc${n}`}>{t("PIC", "Assignee")}</label>
          <select id={`pc${n}`} name="pic_id" defaultValue={r?.pic_id ?? ""}><option value="">{t("Tanpa PIC", "Unassigned")}</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
        <div><label htmlFor={`pt${n}`}>Status</label>
          <select id={`pt${n}`} name="status" defaultValue={r?.status ?? "rencana"}>{Object.entries(PURCHASE_STATUSES).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></div>
    </div>
  );
}

export default async function BudgetPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const t = await getT();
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
  const alert = (err || ok) ? <div className={`alert ${err ? "err" : "ok"}`} role="status">{t(err ?? ok ?? "")}</div> : null;
  const at = typeof sp.at === "string" ? sp.at : null;
  const known = at !== null && (tab === "rab" ? rab.sections.some((s) => `s${s.id}` === at) : at === "baru" || pur.rows.some((r) => `p${r.id}` === at));
  const here = (elId: string) => (known && at === elId ? alert : null);

  return (
    <>
      <PageHeader wide back={{ href: `/projects/${p.id}`, label: p.title }} title={t("Anggaran", "Budget")}
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>}>
        <FeatureSwitch agency={p.agency} slug="anggaran" projectId={p.id} />
        {rab.items > 0 && <Link className="btn ghost small" href={`${base}/cetak`}>{t("Cetak RAB", "Print BOQ")}</Link>}
      </PageHeader>
      {!known && alert}

      <div className="panel">
        <dl className="facts">
          <div><dt>{t("Total RAB", "BOQ total")}</dt><dd className="num">{fmtRp(rab.total)}</dd></div>
          <div><dt>{t("Total pembelian", "Procurement total")}</dt><dd className="num">{fmtRp(pur.total)}</dd></div>
          <div><dt>{t("Pembelian diterima", "Received purchases")}</dt><dd className="num">{fmtRp(pur.received)}</dd></div>
          <div><dt>{t("Baris belum lengkap", "Incomplete lines")}</dt><dd className="num">{rab.incomplete}{t(" RAB · ", " BOQ · ")}{pur.incomplete}{t(" pembelian", " procurement")}</dd></div>
        </dl>
      </div>

      <nav className="seg" aria-label={t("Bagian anggaran", "Budget sections")}>
        <Link href={base} aria-current={tab === "rab" ? "page" : undefined}>{t("RAB", "BOQ")}</Link>
        <Link href={`${base}?tab=pembelian`} aria-current={tab === "pembelian" ? "page" : undefined}>{t("Pembelian", "Procurement")}{pur.rows.length > 0 ? ` (${pur.rows.length})` : ""}</Link>
      </nav>

      {tab === "rab" ? (
        <>
          {rab.sections.length === 0 && (
            <div className="panel">
              <div className="ph2">
                <h2>{t("RAB", "BOQ")}</h2>
                <AskAssistant projectId={p.id} text={t("Susun draf struktur RAB dari lingkup proyek ini.", "Draft a BOQ structure from this project's scope.")}>{t("Buat draf dari lingkup", "Draft from scope")}</AskAssistant>
              </div>
              <Empty title={t("RAB masih kosong", "The BOQ is empty")} />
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
                  <input className="bname" name="name" defaultValue={s.name} required maxLength={120} aria-label={t("Nama kelompok pekerjaan", "Work section name")} />
                  <span className="num bsub"><span className="muted">Subtotal</span> {fmtRp(s.subtotal)}</span>
                </div>
                <div className="brow head" aria-hidden="true"><span>{t("Uraian pekerjaan", "Work description")}</span><span>{t("Satuan", "Unit")}</span><span>{t("Volume", "Quantity")}</span><span>{t("Harga satuan (Rp)", "Unit price (Rp)")}</span><span>{t("Jumlah", "Quantity")}</span><span /></div>
                {s.items.map((i) => (
                  <div className="brow" key={i.id}>
                    <input type="hidden" name={`w_${i.id}`} value={rabSnap(i)} />
                    <span className="bd">
                      <input name={`d_${i.id}`} defaultValue={i.description} required maxLength={300} aria-label={t("Uraian pekerjaan", "Work description")} />
                      {i.ai_generated ? <span className="tag ai" title={t("Dibuat oleh AI, perlu diperiksa", "AI-generated, needs review")}>AI</span> : null}
                    </span>
                    <input name={`u_${i.id}`} defaultValue={i.unit ?? ""} maxLength={20} placeholder={t("Satuan", "Unit")} aria-label={t(`Satuan: ${i.description}`, `Unit: ${i.description}`)} />
                    <input name={`q_${i.id}`} defaultValue={qtyInput(i.qty_milli)} {...QTY} placeholder={t("Volume", "Quantity")} aria-label={t(`Volume: ${i.description}`, `Quantity: ${i.description}`)} />
                    <input name={`p_${i.id}`} defaultValue={i.unit_price ?? ""} {...PRICE} placeholder={t("Harga satuan", "Unit price")} aria-label={t(`Harga satuan: ${i.description}`, `Unit price: ${i.description}`)} />
                    <span className="num bt">{i.total === null ? <span className="muted">{t("belum lengkap", "incomplete")}</span> : fmtRp(i.total)}</span>
                    <Submit formAction={removeItem.bind(null, i.id)} formNoValidate className="ib danger del" aria-label={t(`Hapus baris: ${i.description}`, `Delete line: ${i.description}`)} title={t("Hapus baris", "Delete line")}
                      confirmText={t(`Hapus "${i.description}"? Perubahan yang belum disimpan akan hilang.`, `Delete "${i.description}"? Unsaved changes will be lost.`)}><Icon name="trash" /></Submit>
                  </div>
                ))}
                <div className="brow add">
                  <span className="bd"><input name="d_new" maxLength={300} placeholder={t("Baris baru", "New line")} aria-label={t("Uraian baris baru", "New line description")} /></span>
                  <input name="u_new" maxLength={20} placeholder={t("Satuan", "Unit")} aria-label={t("Satuan baris baru", "New line unit")} />
                  <input name="q_new" {...QTY} placeholder={t("Volume", "Quantity")} aria-label={t("Volume baris baru", "New line quantity")} />
                  <input name="p_new" {...PRICE} placeholder={t("Harga satuan", "Unit price")} aria-label={t("Harga satuan baris baru", "New line unit price")} />
                  <span /><span />
                </div>
                <div className="actions">
                  <Submit pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit>
                  <Submit className="small danger" formAction={removeSection} formNoValidate
                    confirmText={t(`Hapus "${s.name}" (${s.items.length} baris)? Tindakan ini tidak dapat dibatalkan.`, `Delete "${s.name}" (${s.items.length} ${plural(s.items.length, "line")})? This cannot be undone.`)}>{t("Hapus kelompok", "Delete section")}</Submit>
                  <span className="muted">{t("Isi harga dengan angka tanpa titik.", "Enter prices as digits only, without separators.")}</span>
                </div>
              </form>
            </section>
          ))}
          <div className="panel">
            {rab.sections.length > 0 && <div className="btotal"><span>{t("Total RAB", "BOQ total")}</span><b className="num">{fmtRp(rab.total)}</b></div>}
            <form action={addSection} className="row fr">
              <input type="hidden" name="project_id" value={p.id} />
              <input name="name" required maxLength={120} placeholder={t("Kelompok baru, contoh: Pekerjaan persiapan", "New section, for example: Preliminary works")} aria-label={t("Nama kelompok pekerjaan baru", "New work section name")} style={{ flex: "1 1 260px", width: "auto" }} />
              <Submit className="small" pendingText={t("Menambah…", "Adding…")}><Icon name="plus" />{t("Tambah kelompok", "Add section")}</Submit>
            </form>
          </div>
        </>
      ) : (
        <>
          <div className="panel">
            <div className="ph2">
              <h2>{t("Daftar pembelian", "Procurement list")}</h2>
              {pur.rows.length === 0 && (
                <AskAssistant projectId={p.id} text={t("Susun draf daftar pembelian dari lingkup proyek ini.", "Draft a procurement list from this project's scope.")}>{t("Buat draf dari lingkup", "Draft from scope")}</AskAssistant>
              )}
            </div>
            {pur.rows.length === 0 ? (
              <Empty title={t("Belum ada pembelian", "No purchases yet")} />
            ) : pur.rows.map((r) => {
              const late = !!r.needed_by && r.needed_by < today && (r.status === "rencana" || r.status === "dipesan");
              return (
                <details className={`item pitem${r.status === "batal" ? " off" : ""}`} id={`p${r.id}`} key={r.id} open={at === `p${r.id}` || undefined}>
                  <summary>
                    <span className="grow"><b>{r.item}</b> {r.ai_generated ? <span className="tag ai" title={t("Dibuat oleh AI, perlu diperiksa", "AI-generated, needs review")}>AI</span> : null}
                      {(r.spec || r.vendor || r.pic) && <span className="muted pmeta">{[r.spec, r.vendor, r.pic && t(`PIC ${r.pic}`, `Assignee: ${r.pic}`)].filter(Boolean).join(" · ")}</span>}</span>
                    <span className="num">{r.qty_milli === null ? "" : `${fmtQty(r.qty_milli)} ${r.unit ?? ""}`}</span>
                    <span className="num ptotal">{r.total === null ? <span className="muted">{t("belum lengkap", "incomplete")}</span> : fmtRp(r.total)}</span>
                    {r.needed_by && <span className={`num${late ? " overdue" : " muted"}`}>{t.date(r.needed_by, r.needed_by.slice(0, 4) !== today.slice(0, 4))}{late ? t(" · terlambat", " · overdue") : ""}</span>}
                    <StatusTag status={r.status} label={t(isKey(PURCHASE_STATUSES, r.status) ? PURCHASE_STATUSES[r.status] : r.status)} />
                  </summary>
                  <div className="body flat">
                    {here(`p${r.id}`)}
                    <form action={savePurchaseAction} key={`${r.item}|${r.spec}|${r.vendor}|${r.unit}|${r.qty_milli}|${r.unit_price}|${r.needed_by}|${r.pic_id}|${r.status}`}>
                      <input type="hidden" name="project_id" value={p.id} />
                      <input type="hidden" name="id" value={r.id} />
                      <PurchaseFields r={r} users={users} n={String(r.id)} />
                      <div className="actions">
                        <Submit className="small" pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit>
                        <Submit className="small danger" formAction={removePurchase} formNoValidate confirmText={t(`Hapus "${r.item}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${r.item}"? This cannot be undone.`)}>{t("Hapus", "Delete")}</Submit>
                      </div>
                    </form>
                  </div>
                </details>
              );
            })}
          </div>
          <details className="disc" id="baru" open={pur.rows.length === 0 || at === "baru" || undefined}>
            <summary><Icon name="plus" />{t("Tambah pembelian", "Add purchase")}</summary>
            <div className="disc-b">
              {here("baru")}
              <form action={savePurchaseAction}>
                <input type="hidden" name="project_id" value={p.id} />
                <PurchaseFields r={null} users={users} n="baru" />
                <div className="actions"><Submit pendingText={t("Menambah…", "Adding…")}>{t("Tambah pembelian", "Add purchase")}</Submit></div>
              </form>
            </div>
          </details>
        </>
      )}
    </>
  );
}

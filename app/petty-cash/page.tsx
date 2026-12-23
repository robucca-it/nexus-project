import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { canAccess, scopeOf } from "@/lib/access";
import { AGENCIES, AGENCY_CODES, isKey } from "@/lib/config";
import { db } from "@/lib/db";
import { fmtRp } from "@/lib/budget";
import { PETTY_KINDS, categoryNamer, isMonth, listPetty, mayEditCategories, mayEditPetty, summarize } from "@/lib/pettyCash";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Icon } from "@/lib/ui/Icon";
import { PettyCreateForm } from "@/lib/ui/PettyReceipts";
import { ReceiptPreview } from "@/lib/ui/ReceiptPreview";
import { MAX_RECEIPTS, MAX_RECEIPT_BYTES, RECEIPT_ACCEPT, receiptsFor } from "@/lib/pettyReceipts";
import { objectStore } from "@/lib/storage";
import { todayWIB } from "@/lib/util";
import { PettyFields, projectOptions } from "./fields";
import { getT, pageTitle } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

export const generateMetadata = pageTitle(m("Kas kecil", "Petty cash"));

function shift(month: string, d: number): string {
  const [y, m] = month.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + d, 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
}
const C = (c: string, icon = c) => ({ "--c": c, "--i": icon }) as React.CSSProperties;

export default async function PettyCashPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const sp = await searchParams;
  const scope = scopeOf(user);
  const agency = scope ?? (isKey(AGENCIES, sp.agency) ? sp.agency : null);
  const today = todayWIB();
  const thisMonth = today.slice(0, 7);
  const month = isMonth(sp.bulan) && sp.bulan <= thisMonth ? sp.bulan : thisMonth;
  const conn = db();
  const rows = listPetty(conn, agency, month);
  const sum = summarize(conn, agency, month);
  const categoryLabel = categoryNamer(conn);
  const receipts = receiptsFor(conn, rows.map((r) => r.id));
  const mine = AGENCY_CODES.filter((a) => canAccess(user, a));
  const projects = projectOptions(conn, agency ?? scope);
  const q = (over: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const v = { agency: scope ? null : agency, bulan: month === thisMonth ? null : month, ...over };
    for (const [k, x] of Object.entries(v)) if (x) p.set(k, x);
    const s = p.toString();
    return s ? `?${s}` : "";
  };

  return (
    <>
      <PageHeader title={t("Kas kecil", "Petty cash")} icon="wallet" color="#00c7be" sub={t.month(month)}>
        <a href={`/petty-cash/export${q({ bulan: month })}`} className="btn ghost small" download><Icon name="download" />CSV</a>
      </PageHeader>
      <Flash searchParams={searchParams} />
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        {!scope ? <nav className="seg" aria-label={t("Filter divisi", "Filter by division")}>
          <Link href={`/petty-cash${q({ agency: null })}`} aria-current={agency === null ? "page" : undefined}>{t("Semua", "All")}</Link>
          <Link href={`/petty-cash${q({ agency: "WPB" })}`} aria-current={agency === "WPB" ? "page" : undefined}>WP Build</Link>
          <Link href={`/petty-cash${q({ agency: "NRT" })}`} aria-current={agency === "NRT" ? "page" : undefined}>Studio Narta</Link>
        </nav> : <span />}
        <nav className="seg" aria-label={t("Pilih bulan", "Select month")}>
          <Link href={`/petty-cash${q({ bulan: shift(month, -1) })}`} aria-label={t("Bulan sebelumnya", "Previous month")} style={{ paddingInline: 12 }}><Icon name="back" /></Link>
          <Link href={`/petty-cash${q({ bulan: null })}`} aria-current={month === thisMonth ? "page" : undefined}>{t("Bulan ini", "This month")}</Link>
          {month < thisMonth && <Link href={`/petty-cash${q({ bulan: shift(month, 1) })}`} aria-label={t("Bulan berikutnya", "Next month")} style={{ paddingInline: 12 }}><Icon name="chevron" /></Link>}
        </nav>
      </div>

      <section className="kpis" aria-label={t("Ringkasan", "Summary")}>
        <div className={`kpi${sum.balance < 0 ? " warn" : ""}`} style={C(sum.balance < 0 ? "var(--warn)" : "var(--t-green)")}>
          <span className="kpi-l"><Icon name="wallet" />{t("Saldo kas", "Cash balance")}</span>
          <b className="kpi-v money">{fmtRp(sum.balance)}</b>
          <span className="kpi-s">{agency === null && sum.byAgency.length > 1 ? sum.byAgency.map((b) => `${b.agency} ${fmtRp(b.balance)}`).join(" · ") : month === thisMonth ? t("Sampai hari ini", "As of today") : t(`Akhir ${t.month(month)}`, `End of ${t.month(month)}`)}</span>
        </div>
        <div className="kpi" style={C("var(--t-red)")}>
          <span className="kpi-l"><Icon name="receipt" />{t("Pengeluaran", "Expenses")}</span>
          <b className="kpi-v money">{fmtRp(sum.out)}</b>
          <span className="kpi-s">{t.month(month)}</span>
        </div>
        <div className="kpi" style={C("var(--t-blue)", "#0071e3")}>
          <span className="kpi-l"><Icon name="plus" />{t("Pengisian kas", "Top-ups")}</span>
          <b className="kpi-v money">{fmtRp(sum.topup)}</b>
          <span className="kpi-s">{t.month(month)}</span>
        </div>
        <div className="kpi" style={C("var(--t-gray)", "#af52de")}>
          <span className="kpi-l"><Icon name="tasks" />{t("Transaksi", "Transactions")}</span>
          <b className="kpi-v">{sum.count}</b>
          <span className="kpi-s">{sum.byCategory[0] ? `${t("Terbesar", "Largest")}: ${t(categoryLabel(sum.byCategory[0].category))}` : t("Belum ada pengeluaran", "No expenses yet")}</span>
        </div>
      </section>

      {mine.length > 0 && (
        <details className="disc" id="baru" data-drop={t("Bukti pengeluaran baru", "Receipt for a new expense")} open={sp.baru === "1" || (rows.length === 0 && month === thisMonth)}>
          <summary><Icon name="plus" />{t("Catat pengeluaran", "Record an expense")}</summary>
          <PettyCreateForm accept={RECEIPT_ACCEPT} maxBytes={MAX_RECEIPT_BYTES} maxFiles={MAX_RECEIPTS} storage={objectStore() !== null}>
            {mine.length > 1 ? (
              <div className="grid3"><div><label htmlFor="pag">{t("Divisi", "Division")}</label>
                <select id="pag" name="agency" defaultValue={agency ?? mine[0]}>{mine.map((a) => <option key={a} value={a}>{AGENCIES[a]}</option>)}</select></div></div>
            ) : <input type="hidden" name="agency" value={mine[0]} />}
            <PettyFields conn={conn} e={null} today={today} projects={projects} n="baru" editCategories={mayEditCategories(user)} />
          </PettyCreateForm>
        </details>
      )}

      <div className="panel">
        {rows.length === 0 ? <Empty title={t("Belum ada transaksi", "No transactions yet")} /> : (
          <table className="rt">
            <thead><tr><th>{t("Tanggal", "Date")}</th><th>{t("Keperluan", "Description")}</th><th>{t("Kategori", "Category")}</th><th>{t("Proyek", "Project")}</th><th>{t("Dicatat oleh", "Recorded by")}</th><th className="r">{t("Masuk", "Cash in")}</th><th className="r">{t("Keluar", "Cash out")}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td data-l={t("Tanggal", "Date")} className="nl num">{t.date(r.entry_date)}</td>
                  <td className="pri">
                    {mayEditPetty(user, r) ? <Link href={`/petty-cash/${r.id}`}>{r.description}</Link> : r.description}
                    <div className="row muted" style={{ gap: 8, fontWeight: 400, marginTop: 2 }}>
                      {agency === null && <AgencyTag agency={r.agency} />}
                      {r.kind === "isi" && <span>{t(PETTY_KINDS.isi)}</span>}
                      {r.note && <span>{r.note}</span>}
                      {(receipts.get(r.id) ?? []).map((b, n, all) => (
                        <ReceiptPreview key={b.id} id={b.id} name={b.name} mime={b.mime} className="txt pc-bukti" title={b.name}>
                          <Icon name="receipt" />{all.length > 1 ? t(`Bukti ${n + 1}`, `Receipt ${n + 1}`) : t("Bukti", "Receipt")}
                        </ReceiptPreview>
                      ))}
                    </div>
                  </td>
                  <td data-l={t("Kategori", "Category")} className={r.category ? "nl" : "nil"}>{r.category ? t(categoryLabel(r.category)) : "-"}</td>
                  <td data-l={t("Proyek", "Project")} className={r.project_id ? "nl" : "nil"}>{r.project_id ? <Link href={`/projects/${r.project_id}`}>{r.project_code}</Link> : "-"}</td>
                  <td data-l={t("Dicatat oleh", "Recorded by")}>{r.creator ?? "-"}</td>
                  <td data-l={t("Masuk", "Cash in")} className={`r num nl amt in${r.kind === "isi" ? "" : " nil"}`}>{r.kind === "isi" ? fmtRp(r.amount) : "-"}</td>
                  <td data-l={t("Keluar", "Cash out")} className={`r num nl amt out${r.kind === "keluar" ? "" : " nil"}`}>{r.kind === "keluar" ? fmtRp(r.amount) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {sum.byCategory.length > 0 && (
        <div className="panel">
          <h2>{t("Per kategori", "By category")}</h2>
          <table className="rt">
            <tbody>
              {sum.byCategory.map((c) => (
                <tr key={c.category}><td className="pri">{t(categoryLabel(c.category))}</td><td data-l={t("Transaksi", "Transactions")} className="num">{c.count}×</td><td data-l="Total" className="r num nl amt">{fmtRp(c.total)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { canAccess, scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { fmtRp } from "@/lib/budget";
import { MAX_DIVISION_NAME, PETTY_KINDS, categoryNamer, isMonth, listDivisions, listPetty, mayEditCategories, mayEditDivisions, mayEditPetty, pettyMonths, summarize } from "@/lib/pettyCash";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Icon } from "@/lib/ui/Icon";
import { NavSelect } from "@/lib/ui/NavSelect";
import { DivisionField } from "@/lib/ui/PettyCategory";
import { PettyCreateForm } from "@/lib/ui/PettyReceipts";
import { ReceiptPreview } from "@/lib/ui/ReceiptPreview";
import { MAX_RECEIPTS, MAX_RECEIPT_BYTES, RECEIPT_ACCEPT, receiptsFor } from "@/lib/pettyReceipts";
import { objectStore } from "@/lib/storage";
import { todayWIB } from "@/lib/util";
import { PettyFields, projectOptions } from "./fields";
import { getT, pageTitle } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

export const generateMetadata = pageTitle(m("Kas kecil", "Petty cash"));

const C = (c: string, icon = c) => ({ "--c": c, "--i": icon }) as React.CSSProperties;

export default async function PettyCashPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const sp = await searchParams;
  const scope = scopeOf(user);
  const conn = db();
  const divisions = listDivisions(conn).filter((d) => canAccess(user, d.code));
  const divisionName = (code: string) => divisions.find((d) => d.code === code)?.name ?? code;
  const agency = scope ?? divisions.find((d) => d.code === sp.agency)?.code ?? null;
  const today = todayWIB();
  const thisMonth = today.slice(0, 7);
  const month = isMonth(sp.bulan) && sp.bulan <= thisMonth ? sp.bulan : thisMonth;
  const rows = listPetty(conn, agency, month);
  const sum = summarize(conn, agency, month);
  const categoryLabel = categoryNamer(conn);
  const receipts = receiptsFor(conn, rows.map((r) => r.id));
  // Dua divisi muat di kartu saldo; lebih dari itu dirinci di panel sendiri.
  const perDivision = agency === null && divisions.length > 2;
  const projects = projectOptions(conn, agency ?? scope);
  const q = (over: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const v = { agency: scope ? null : agency, bulan: month === thisMonth ? null : month, ...over };
    for (const [k, x] of Object.entries(v)) if (x) p.set(k, x);
    const s = p.toString();
    return s ? `?${s}` : "";
  };
  const months = pettyMonths(conn, scope, thisMonth);
  if (!months.includes(month)) months.push(month);
  const at = (over: Record<string, string | null>) => `/petty-cash${q(over)}`;

  return (
    <>
      <PageHeader title={t("Kas kecil", "Petty cash")} icon="wallet" color="#00c7be" sub={[!scope && agency && divisionName(agency), t.month(month)].filter(Boolean).join(" · ")}>
        {!scope && <NavSelect icon="filter" active={agency !== null} label={t("Filter divisi", "Filter by division")} value={at({})}
          options={[{ href: at({ agency: null }), label: t("Semua divisi", "All divisions") }, ...divisions.map((d) => ({ href: at({ agency: d.code }), label: d.name }))]} />}
        <NavSelect icon="calendar" active={month !== thisMonth} label={t("Pilih bulan", "Select month")} value={at({})}
          options={months.map((b) => ({ href: at({ bulan: b === thisMonth ? null : b }), label: t.month(b) }))} />
        <a href={`/petty-cash/export${q({ bulan: month })}`} className="icsel" download aria-label={t("Unduh CSV", "Download CSV")} title={t("Unduh CSV", "Download CSV")}><Icon name="download" /></a>
      </PageHeader>
      <Flash searchParams={searchParams} />
      <section className="kpis" aria-label={t("Ringkasan", "Summary")}>
        <div className={`kpi${sum.balance < 0 ? " warn" : ""}`} style={C(sum.balance < 0 ? "var(--warn)" : "var(--t-green)")}>
          <span className="kpi-l"><Icon name="wallet" />{t("Saldo kas", "Cash balance")}</span>
          <b className="kpi-v money">{fmtRp(sum.balance)}</b>
          <span className="kpi-s">{agency === null && !perDivision && sum.byAgency.length > 1 ? sum.byAgency.map((b) => `${divisionName(b.agency)} ${fmtRp(b.balance)}`).join(" · ") : month === thisMonth ? t("Sampai hari ini", "As of today") : t(`Akhir ${t.month(month)}`, `End of ${t.month(month)}`)}</span>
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

      {divisions.length > 0 && (
        <details className="disc" id="baru" data-drop={t("Bukti pengeluaran baru", "Receipt for a new expense")} open={sp.baru === "1" || (rows.length === 0 && month === thisMonth)}>
          <summary><Icon name="plus" />{t("Catat pengeluaran", "Record an expense")}</summary>
          <PettyCreateForm accept={RECEIPT_ACCEPT} maxBytes={MAX_RECEIPT_BYTES} maxFiles={MAX_RECEIPTS} storage={objectStore() !== null}>
            {divisions.length > 1
              ? <div className="grid3"><DivisionField id="pag" value={agency ?? divisions[0].code} divisions={divisions} editable={mayEditDivisions(user)} maxLength={MAX_DIVISION_NAME} /></div>
              : <input type="hidden" name="agency" value={divisions[0].code} />}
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
                      {agency === null && <AgencyTag agency={r.agency} name={divisionName(r.agency)} />}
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
                  <td data-l={t("Proyek", "Project")} className={r.project_id ? "nl" : "nil"}>{r.project_id ? <Link href={`/projects/${r.project_id}`}>{r.project_title}</Link> : "-"}</td>
                  <td data-l={t("Dicatat oleh", "Recorded by")}>{r.creator ?? "-"}</td>
                  <td data-l={t("Masuk", "Cash in")} className={`r num nl amt in${r.kind === "isi" ? "" : " nil"}`}>{r.kind === "isi" ? fmtRp(r.amount) : "-"}</td>
                  <td data-l={t("Keluar", "Cash out")} className={`r num nl amt out${r.kind === "keluar" ? "" : " nil"}`}>{r.kind === "keluar" ? fmtRp(r.amount) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {perDivision && (
        <div className="panel">
          <h2>{t("Saldo per divisi", "Balance by division")}</h2>
          <table className="rt">
            <tbody>
              {divisions.map((d) => (
                <tr key={d.code}><td className="pri"><Link href={at({ agency: d.code })}>{d.name}</Link></td><td data-l={t("Saldo", "Balance")} className="r num nl amt">{fmtRp(sum.byAgency.find((b) => b.agency === d.code)?.balance ?? 0)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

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

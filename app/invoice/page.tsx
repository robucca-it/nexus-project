import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { canAccess, scopeOf } from "@/lib/access";
import { AGENCIES, AGENCY_CODES, isKey } from "@/lib/config";
import { db } from "@/lib/db";
import { fmtRp } from "@/lib/budget";
import { INVOICE_STATUSES, listInvoices, mayEditProfile } from "@/lib/invoices";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader, StatusTag } from "@/lib/ui/Page";
import { Icon } from "@/lib/ui/Icon";
import { todayWIB } from "@/lib/util";
import { getT, pageTitle } from "@/lib/i18nServer";
import { m, plural } from "@/lib/i18n";

export const generateMetadata = pageTitle(m("Invoice", "Invoices"));

export default async function InvoicesPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const sp = await searchParams;
  const scope = scopeOf(user);
  const agency = scope ?? (isKey(AGENCIES, sp.agency) ? sp.agency : null);
  const rows = listInvoices(db(), agency);
  const mine = AGENCY_CODES.filter((a) => canAccess(user, a));
  const today = todayWIB();
  return (
    <>
      <PageHeader wide title={t("Invoice", "Invoices")} icon="receipt" color="#ff9500" sub={rows.length ? t(`${rows.length} invoice`, `${rows.length} ${plural(rows.length, "invoice")}`) : undefined}>
        {mine.some((a) => mayEditProfile(user, a)) && <Link href="/invoice/pengaturan" className="btn ghost small">{t("Rekening & kontak", "Bank & contact details")}</Link>}
        {mine.map((a) => <Link key={a} href={`/invoice/baru?divisi=${a}`} className="btn small"><Icon name="plus" />{mine.length > 1 ? AGENCIES[a] : t("Invoice baru", "New invoice")}</Link>)}
      </PageHeader>
      <Flash searchParams={searchParams} />
      {!scope && <nav className="seg" aria-label={t("Filter divisi", "Filter by division")}>
        <Link href="/invoice" aria-current={agency === null ? "page" : undefined}>{t("Semua", "All")}</Link>
        <Link href="/invoice?agency=WPB" aria-current={agency === "WPB" ? "page" : undefined}>WP Build</Link>
        <Link href="/invoice?agency=NRT" aria-current={agency === "NRT" ? "page" : undefined}>Studio Narta</Link>
      </nav>}
      <div className="panel">
        {rows.length === 0 ? <Empty title={t("Belum ada invoice", "No invoices yet")} /> : (
          <table className="rt">
            <thead><tr><th>Invoice</th><th>{t("Klien", "Client")}</th><th>{t("Tanggal", "Date")}</th><th>{t("Jatuh tempo", "Due date")}</th><th className="r">Total</th><th className="r">{t("Sisa tagihan", "Balance due")}</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const over = r.status === "terkirim" && !!r.due_date && r.due_date < today;
                return (
                  <tr key={r.id}>
                    <td className="pri">
                      <Link href={`/invoice/${r.id}`} className="num">{r.no}</Link>
                      <div className="row muted" style={{ gap: 8, fontWeight: 400, marginTop: 2 }}><AgencyTag agency={r.agency} />{r.subject && <span>{r.subject}</span>}</div>
                    </td>
                    <td data-l={t("Klien", "Client")} className="nl">{r.billed_to}</td>
                    <td data-l={t("Tanggal", "Date")} className="num nil">{t.date(r.issue_date, true)}</td>
                    <td data-l={t("Jatuh tempo", "Due date")} className={`num${over ? " overdue" : ""}${r.due_date ? "" : " nil"}`}>{t.date(r.due_date, true)}{over ? t(" · terlambat", " · overdue") : ""}</td>
                    <td data-l="Total" className="r num nl amt">{fmtRp(r.total)}</td>
                    <td data-l={t("Sisa tagihan", "Balance due")} className={`r num${r.status === "lunas" || r.status === "batal" ? " nil" : ""}`}>{r.status === "lunas" || r.status === "batal" ? "-" : fmtRp(r.due)}</td>
                    <td data-l="Status" className="nl st"><StatusTag status={r.status} label={t(INVOICE_STATUSES[r.status])} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

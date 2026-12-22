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
import { fmtDate, todayWIB } from "@/lib/util";

export const metadata = { title: "Invoice · Narta Dev" };

export default async function InvoicesPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const scope = scopeOf(user);
  const agency = scope ?? (isKey(AGENCIES, sp.agency) ? sp.agency : null);
  const rows = listInvoices(db(), agency);
  const mine = AGENCY_CODES.filter((a) => canAccess(user, a));
  const today = todayWIB();
  return (
    <>
      <PageHeader wide title="Invoice" icon="receipt" color="#ff9500" sub={rows.length ? `${rows.length} invoice` : undefined}>
        {mine.some((a) => mayEditProfile(user, a)) && <Link href="/invoice/pengaturan" className="btn ghost small">Rekening & kontak</Link>}
        {mine.map((a) => <Link key={a} href={`/invoice/baru?divisi=${a}`} className="btn small"><Icon name="plus" />{mine.length > 1 ? AGENCIES[a] : "Invoice baru"}</Link>)}
      </PageHeader>
      <Flash searchParams={searchParams} />
      {!scope && <nav className="seg" aria-label="Filter divisi">
        <Link href="/invoice" aria-current={agency === null ? "page" : undefined}>Semua</Link>
        <Link href="/invoice?agency=WPB" aria-current={agency === "WPB" ? "page" : undefined}>WP Build</Link>
        <Link href="/invoice?agency=NRT" aria-current={agency === "NRT" ? "page" : undefined}>Studio Narta</Link>
      </nav>}
      <div className="panel">
        {rows.length === 0 ? <Empty title="Belum ada invoice" /> : (
          <table className="rt">
            <thead><tr><th>Invoice</th><th>Klien</th><th>Tanggal</th><th>Jatuh tempo</th><th className="r">Total</th><th className="r">Sisa</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const over = r.status === "terkirim" && !!r.due_date && r.due_date < today;
                return (
                  <tr key={r.id}>
                    <td className="pri">
                      <Link href={`/invoice/${r.id}`} className="num">{r.no}</Link>
                      <div className="row muted" style={{ gap: 8, fontWeight: 400, marginTop: 2 }}><AgencyTag agency={r.agency} />{r.subject && <span>{r.subject}</span>}</div>
                    </td>
                    <td data-l="Klien" className="nl">{r.billed_to}</td>
                    <td data-l="Tanggal" className="num nil">{fmtDate(r.issue_date, true)}</td>
                    <td data-l="Jatuh tempo" className={`num${over ? " overdue" : ""}${r.due_date ? "" : " nil"}`}>{fmtDate(r.due_date, true)}{over ? " · telat" : ""}</td>
                    <td data-l="Total" className="r num nl amt">{fmtRp(r.total)}</td>
                    <td data-l="Sisa" className={`r num${r.status === "lunas" || r.status === "batal" ? " nil" : ""}`}>{r.status === "lunas" || r.status === "batal" ? "-" : fmtRp(r.due)}</td>
                    <td data-l="Status" className="nl st"><StatusTag status={r.status} label={INVOICE_STATUSES[r.status]} /></td>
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

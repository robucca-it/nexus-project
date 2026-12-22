import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { canAccess, scopeOf } from "@/lib/access";
import { AGENCIES, AGENCY_CODES, isKey } from "@/lib/config";
import { db } from "@/lib/db";
import { fmtRp } from "@/lib/budget";
import { PETTY_KINDS, isMonth, listPetty, mayEditPetty, summarize } from "@/lib/pettyCash";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Icon } from "@/lib/ui/Icon";
import { PettyCreateForm } from "@/lib/ui/PettyReceipts";
import { MAX_RECEIPTS, MAX_RECEIPT_BYTES, RECEIPT_ACCEPT, receiptsFor } from "@/lib/pettyReceipts";
import { objectStore } from "@/lib/storage";
import { fmtDate, todayWIB } from "@/lib/util";
import { PettyFields, projectOptions } from "./fields";

export const metadata = { title: "Petty cash · Narta Dev" };

function shift(month: string, d: number): string {
  const [y, m] = month.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + d, 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
}
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
const C = (c: string) => ({ "--c": c }) as React.CSSProperties;

export default async function PettyCashPage({ searchParams }: { searchParams: SearchParams }) {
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
      <PageHeader title="Petty cash" icon="wallet" color="#00c7be" sub={monthLabel(month)}>
        <a href={`/petty-cash/export${q({ bulan: month })}`} className="btn ghost small" download><Icon name="download" />CSV</a>
      </PageHeader>
      <Flash searchParams={searchParams} />
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        {!scope ? <nav className="seg" aria-label="Filter divisi">
          <Link href={`/petty-cash${q({ agency: null })}`} aria-current={agency === null ? "page" : undefined}>Semua</Link>
          <Link href={`/petty-cash${q({ agency: "WPB" })}`} aria-current={agency === "WPB" ? "page" : undefined}>WP Build</Link>
          <Link href={`/petty-cash${q({ agency: "NRT" })}`} aria-current={agency === "NRT" ? "page" : undefined}>Studio Narta</Link>
        </nav> : <span />}
        <nav className="seg" aria-label="Pilih bulan">
          <Link href={`/petty-cash${q({ bulan: shift(month, -1) })}`} aria-label="Bulan sebelumnya" style={{ paddingInline: 12 }}><Icon name="back" /></Link>
          <Link href={`/petty-cash${q({ bulan: null })}`} aria-current={month === thisMonth ? "page" : undefined}>Bulan ini</Link>
          {month < thisMonth && <Link href={`/petty-cash${q({ bulan: shift(month, 1) })}`} aria-label="Bulan berikutnya" style={{ paddingInline: 12 }}><Icon name="chevron" /></Link>}
        </nav>
      </div>

      <section className="kpis" aria-label="Ringkasan">
        <div className={`kpi${sum.balance < 0 ? " warn" : ""}`} style={C(sum.balance < 0 ? "var(--warn)" : "#34c759")}>
          <span className="kpi-l"><Icon name="wallet" />Saldo kas</span>
          <b className="kpi-v money">{fmtRp(sum.balance)}</b>
          <span className="kpi-s">{agency === null && sum.byAgency.length > 1 ? sum.byAgency.map((b) => `${b.agency} ${fmtRp(b.balance)}`).join(" · ") : month === thisMonth ? "Sampai hari ini" : `Akhir ${monthLabel(month)}`}</span>
        </div>
        <div className="kpi" style={C("#ff3b30")}>
          <span className="kpi-l"><Icon name="receipt" />Keluar</span>
          <b className="kpi-v money">{fmtRp(sum.out)}</b>
          <span className="kpi-s">{monthLabel(month)}</span>
        </div>
        <div className="kpi" style={C("#0071e3")}>
          <span className="kpi-l"><Icon name="plus" />Isi kas</span>
          <b className="kpi-v money">{fmtRp(sum.topup)}</b>
          <span className="kpi-s">{monthLabel(month)}</span>
        </div>
        <div className="kpi" style={C("#8e8e93")}>
          <span className="kpi-l"><Icon name="tasks" />Catatan</span>
          <b className="kpi-v">{sum.count}</b>
          <span className="kpi-s">{sum.byCategory[0] ? `Paling banyak ${sum.byCategory[0].category}` : "Belum ada pengeluaran"}</span>
        </div>
      </section>

      {mine.length > 0 && (
        <details className="disc" open={rows.length === 0 && month === thisMonth}>
          <summary><Icon name="plus" />Catat pengeluaran</summary>
          <PettyCreateForm accept={RECEIPT_ACCEPT} maxBytes={MAX_RECEIPT_BYTES} maxFiles={MAX_RECEIPTS} storage={objectStore() !== null}>
            {mine.length > 1 ? (
              <div className="grid3"><div><label htmlFor="pag">Divisi</label>
                <select id="pag" name="agency" defaultValue={agency ?? mine[0]}>{mine.map((a) => <option key={a} value={a}>{AGENCIES[a]}</option>)}</select></div></div>
            ) : <input type="hidden" name="agency" value={mine[0]} />}
            <PettyFields e={null} today={today} projects={projects} n="baru" />
          </PettyCreateForm>
        </details>
      )}

      <div className="panel">
        {rows.length === 0 ? <Empty title="Belum ada catatan" /> : (
          <table className="rt">
            <thead><tr><th>Tanggal</th><th>Keperluan</th><th>Kategori</th><th>Proyek</th><th>Dicatat</th><th className="r">Masuk</th><th className="r">Keluar</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td data-l="Tanggal" className="nl num">{fmtDate(r.entry_date)}</td>
                  <td className="pri">
                    {mayEditPetty(user, r) ? <Link href={`/petty-cash/${r.id}`}>{r.description}</Link> : r.description}
                    <div className="row muted" style={{ gap: 8, fontWeight: 400, marginTop: 2 }}>
                      {agency === null && <AgencyTag agency={r.agency} />}
                      {r.kind === "isi" && <span>{PETTY_KINDS.isi}</span>}
                      {r.note && <span>{r.note}</span>}
                      {(receipts.get(r.id) ?? []).map((b, n, all) => (
                        <a key={b.id} href={`/petty-cash/bukti/${b.id}`} target="_blank" rel="noopener" className="pc-bukti" title={b.name}>
                          <Icon name="receipt" />{all.length > 1 ? `Bukti ${n + 1}` : "Bukti"}
                        </a>
                      ))}
                    </div>
                  </td>
                  <td data-l="Kategori" className={r.category ? "nl" : "nil"}>{r.category ?? "-"}</td>
                  <td data-l="Proyek" className={r.project_id ? "nl" : "nil"}>{r.project_id ? <Link href={`/projects/${r.project_id}`}>{r.project_code}</Link> : "-"}</td>
                  <td data-l="Dicatat">{r.creator ?? "-"}</td>
                  <td data-l="Masuk" className={`r num nl amt in${r.kind === "isi" ? "" : " nil"}`}>{r.kind === "isi" ? fmtRp(r.amount) : "-"}</td>
                  <td data-l="Keluar" className={`r num nl amt out${r.kind === "keluar" ? "" : " nil"}`}>{r.kind === "keluar" ? fmtRp(r.amount) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {sum.byCategory.length > 0 && (
        <div className="panel">
          <h2>Per kategori</h2>
          <table className="rt">
            <tbody>
              {sum.byCategory.map((c) => (
                <tr key={c.category}><td className="pri">{c.category}</td><td data-l="Catatan" className="num">{c.count}×</td><td data-l="Total" className="r num nl amt">{fmtRp(c.total)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

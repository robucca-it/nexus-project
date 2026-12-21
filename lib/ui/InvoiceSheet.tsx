import { fmtQty } from "@/lib/budget";
import type { Invoice, InvoiceProfile } from "@/lib/invoices";

// Lembar invoice untuk klien (A4). Dipakai halaman tim (/invoice/[id]) dan halaman klien
// (/review/invoice/[token]). Teks dokumen berbahasa Inggris mengikuti contoh invoice WP Build;
// warnanya tetap "kertas" (terang) walau aplikasi sedang mode gelap.

const EN_DATE = { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" } as const;
const enDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", EN_DATE);
const rp = (n: number) => `Rp${n.toLocaleString("id-ID")}`;
const pct = (bp: number) => `${(bp / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;

export function Wordmark({ agency }: { agency: string }) {
  return agency === "WPB"
    ? <span className="wm wm-wpb" aria-label="WP Build"><b>WP</b>build<i>.</i></span>
    : <span className="wm wm-nrt" aria-label="Studio Narta">Studio Narta<i>.</i></span>;
}

export function InvoiceSheet({ inv, profile, photoSrc }: { inv: Invoice; profile: InvoiceProfile; photoSrc: (fileId: number) => string }) {
  const t = inv.totals;
  const hasExtra = t.discount > 0 || inv.tax_bp > 0 || t.paid > 0;
  return (
    <div className={`inv inv-${inv.agency}`}>
      <article className="inv-page">
        <header className="inv-top">
          <Wordmark agency={inv.agency} />
          <div className="inv-title">
            <h2>Invoice</h2>
            <span className="inv-no">{inv.no}</span>
            {inv.status === "lunas" && <span className="inv-stamp">Paid</span>}
            {inv.status === "draf" && <span className="inv-stamp draft">Draft</span>}
            {inv.status === "batal" && <span className="inv-stamp void">Void</span>}
          </div>
        </header>

        <section className="inv-meta">
          <div className="inv-to">
            <span className="k">Billed to</span>
            <b>{inv.billed_to}</b>
            {inv.subject && <span className="inv-subj">{inv.subject}</span>}
          </div>
          <dl>
            <div><dt>Invoice date</dt><dd>{enDate(inv.issue_date)}</dd></div>
            {inv.due_date && <div><dt>Due date</dt><dd>{enDate(inv.due_date)}</dd></div>}
            <div><dt>Reference no.</dt><dd>{inv.no}</dd></div>
          </dl>
        </section>

        <p className="inv-greet">Dear Sir/Madam, please find our invoice for the agreed work and items listed below.</p>

        <table className="inv-t">
          <thead>
            <tr><th className="c">No</th><th>Description</th><th className="c">Qty</th><th className="c">Unit</th><th className="r">Unit price</th><th className="r">Amount</th></tr>
          </thead>
          <tbody>
            {inv.items.map((it, n) => (
              <tr key={it.id}>
                <td className="c num">{n + 1}</td>
                <td>{it.description}</td>
                <td className="c num">{fmtQty(it.qty_milli)}</td>
                <td className="c">{it.unit ?? ""}</td>
                <td className="r num">{rp(it.unit_price)}</td>
                <td className="r num">{rp(it.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="inv-sum">
          <dl>
            <div><dt>Subtotal</dt><dd className="num">{rp(t.subtotal)}</dd></div>
            {t.discount > 0 && <div><dt>Discount</dt><dd className="num">−{rp(t.discount)}</dd></div>}
            {inv.tax_bp > 0 && <div><dt>Tax {pct(inv.tax_bp)}</dt><dd className="num">{rp(t.tax)}</dd></div>}
            {hasExtra && <div className="tot"><dt>Total</dt><dd className="num">{rp(t.total)}</dd></div>}
            {t.paid > 0 && <div><dt>Paid</dt><dd className="num">−{rp(t.paid)}</dd></div>}
          </dl>
          <div className="inv-due"><span>Amount due</span><b className="num">{rp(t.due)}</b></div>
        </section>

        {inv.note && <p className="inv-note"><b>Note</b>{inv.note}</p>}

        <section className="inv-foot">
          <div className="inv-pay">
            <h3>Payment information</h3>
            {profile.bank || profile.account_no ? (
              <p><b>{profile.bank}</b><br /><span className="num acc">{profile.account_no}</span><br />a.n. {profile.account_name}</p>
            ) : <p className="inv-missing">Payment details not set.</p>}
            {(profile.phone || profile.email) && (
              <>
                <h3>Contact</h3>
                <p>{profile.phone}{profile.phone && profile.email && <br />}{profile.email}</p>
              </>
            )}
          </div>
          <div className="inv-sign">
            <span>Best regards,</span>
            <div className="inv-sign-space" />
            <b>{profile.signer || (inv.agency === "WPB" ? "WP Build" : "Studio Narta")}</b>
          </div>
        </section>

        <footer className="inv-band">
          <span>{inv.agency === "WPB" ? "WP Build" : "Studio Narta"}</span>
          {profile.address && <span>{profile.address}</span>}
          {profile.email && <span>{profile.email}</span>}
        </footer>
      </article>

      {inv.photos.length > 0 && (
        <article className="inv-page inv-docs">
          <header className="inv-docs-h"><Wordmark agency={inv.agency} /><span>Documentation · {inv.no}</span></header>
          <div className="inv-grid">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {inv.photos.map((id) => <img key={id} src={photoSrc(id)} alt="" loading="lazy" />)}
          </div>
        </article>
      )}
    </div>
  );
}

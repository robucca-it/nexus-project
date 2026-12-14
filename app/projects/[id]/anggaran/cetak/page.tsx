import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { fmtQty, fmtRp, getRab } from "@/lib/budget";
import { db } from "@/lib/db";
import { fmtDate, todayWIB } from "@/lib/util";
import { PageHeader } from "@/lib/ui/Page";
import { PrintButton } from "@/lib/ui/PrintButton";

// Tampilan baca RAB untuk dicetak atau disimpan sebagai PDF dari dialog cetak browser.
// Navigasi aplikasi disembunyikan saat dicetak (aturan @media print di globals.css).
export default async function RabPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as { id: number; code: string; agency: string; title: string; client: string } | undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) notFound();
  const rab = getRab(conn, p.id);

  return (
    <>
      <div className="noprint">
        <PageHeader back={{ href: `/projects/${p.id}/anggaran`, label: "Anggaran" }} title="Cetak RAB">
          <PrintButton>Cetak atau simpan PDF</PrintButton>
        </PageHeader>
      </div>
      <article className="panel sheet">
        <header className="sheet-h">
          <h2>Rencana Anggaran Biaya</h2>
          <p><b>{p.title}</b><br />{p.client} · <span className="num">{p.code}</span> · {fmtDate(todayWIB(), true)}</p>
        </header>
        {rab.sections.length === 0 ? <p className="muted">RAB masih kosong.</p> : (
          <table className="sheet-t">
            <thead><tr><th className="no">No</th><th>Uraian pekerjaan</th><th>Satuan</th><th className="r">Volume</th><th className="r">Harga satuan</th><th className="r">Jumlah</th></tr></thead>
            {rab.sections.map((s, si) => (
              <tbody key={s.id}>
                <tr className="sec"><th className="no" scope="rowgroup">{si + 1}</th><th colSpan={5} scope="rowgroup">{s.name}</th></tr>
                {s.items.map((i, ii) => (
                  <tr key={i.id}>
                    <td className="no num">{si + 1}.{ii + 1}</td>
                    <td>{i.description}</td>
                    <td>{i.unit ?? ""}</td>
                    <td className="r num">{i.qty_milli === null ? "" : fmtQty(i.qty_milli)}</td>
                    <td className="r num">{i.unit_price === null ? "" : fmtRp(i.unit_price)}</td>
                    <td className="r num">{i.total === null ? "" : fmtRp(i.total)}</td>
                  </tr>
                ))}
                <tr className="sub"><td /><td colSpan={4}>Subtotal {s.name}</td><td className="r num">{fmtRp(s.subtotal)}</td></tr>
              </tbody>
            ))}
            <tfoot><tr><td /><td colSpan={4}>Total</td><td className="r num">{fmtRp(rab.total)}</td></tr></tfoot>
          </table>
        )}
        {rab.incomplete > 0 && <p className="sheet-n"><b>{rab.incomplete} baris belum lengkap</b> (volume atau harga kosong) dan belum termasuk dalam total.</p>}
        <p className="sheet-n">Total adalah penjumlahan baris di atas. Pajak, jasa, dan pembulatan belum termasuk.</p>
      </article>
    </>
  );
}

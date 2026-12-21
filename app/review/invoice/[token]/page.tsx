import type { Metadata } from "next";
import { db } from "@/lib/db";
import { findSharedInvoice, getProfile } from "@/lib/invoices";
import { InvoiceSheet } from "@/lib/ui/InvoiceSheet";
import { PrintButton } from "@/lib/ui/PrintButton";

// Halaman untuk KLIEN: tanpa login, tanpa navigasi internal. Hanya invoice di balik token,
// dan hanya bila statusnya Terkirim atau Lunas (draf dan batal tidak pernah terbuka).

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const inv = findSharedInvoice(db(), (await params).token);
  return { title: inv ? inv.code : "Invoice", robots: { index: false, follow: false } };
}

export default async function SharedInvoicePage({ params }: Props) {
  const { token } = await params;
  const conn = db();
  const inv = findSharedInvoice(conn, token);
  if (!inv) {
    return (
      <div className="review">
        <div className="panel">
          <h1>Link-nya udah nggak aktif</h1>
          <p>Minta link baru ke tim kami, ya.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="inv-shared">
      <div className="noprint inv-shared-bar"><PrintButton>Download PDF</PrintButton></div>
      <InvoiceSheet inv={inv} profile={getProfile(conn, inv.agency)} photoSrc={(f) => `/review/invoice/${token}/foto/${f}`} />
    </div>
  );
}

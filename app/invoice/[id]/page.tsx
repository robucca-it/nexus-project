import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { AGENCIES } from "@/lib/config";
import { db } from "@/lib/db";
import { objectStore } from "@/lib/storage";
import { fmtRp } from "@/lib/budget";
import { INVOICE_STATUSES, MAX_INVOICE_PHOTOS, getInvoice, getProfile, linkActive, photoChoices, profileReady } from "@/lib/invoices";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { PageHeader, StatusTag } from "@/lib/ui/Page";
import { Icon } from "@/lib/ui/Icon";
import { PrintButton } from "@/lib/ui/PrintButton";
import { Submit } from "@/lib/ui/Submit";
import { InvoiceSheet } from "@/lib/ui/InvoiceSheet";
import { fmtDate } from "@/lib/util";
import { deleteInvoiceAction, linkAction, photosAction, revokeLinkAction, statusAction } from "../actions";

type Props = { params: Promise<{ id: string }>; searchParams: SearchParams };

// Judul halaman = nama berkas default saat disimpan sebagai PDF dari dialog cetak.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const inv = getInvoice(db(), Number((await params).id));
  return { title: inv ? inv.code : "Invoice" };
}

export default async function InvoicePage({ params, searchParams }: Props) {
  const user = await requireUser();
  const conn = db();
  const inv = getInvoice(conn, Number((await params).id));
  if (!inv || !canAccess(user, inv.agency)) notFound();
  const profile = getProfile(conn, inv.agency);
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const live = linkActive(inv);
  const url = live ? `${proto}://${host}/review/invoice/${inv.share_token}` : "";
  const wa = live ? `https://wa.me/?text=${encodeURIComponent(`Halo, berikut invoice ${inv.no} dari ${AGENCIES[inv.agency]} sebesar ${fmtRp(inv.totals.due)}:\n${url}`)}` : "";
  const choices = inv.project_id && objectStore() ? photoChoices(conn, inv.project_id) : [];
  const id = <input type="hidden" name="id" value={inv.id} />;

  return (
    <>
      <div className="noprint">
        <PageHeader wide back={{ href: "/invoice", label: "Invoice" }} title={inv.no}
          sub={<><AgencyTag agency={inv.agency} /><StatusTag status={inv.status} label={INVOICE_STATUSES[inv.status]} />
            {inv.project_id && <Link href={`/projects/${inv.project_id}`}>{inv.project_code} · {inv.project_title}</Link>}</>}>
          <Link href={`/invoice/${inv.id}/edit`} className="btn ghost small">Edit</Link>
          <PrintButton>Print / PDF</PrintButton>
        </PageHeader>
        <Flash searchParams={searchParams} />
        {!profileReady(profile) && <div className="alert err">Rekening {AGENCIES[inv.agency]} belum diisi, jadi info pembayaran kosong. <Link href="/invoice/pengaturan">Isi di sini</Link></div>}

        <div className="inv-tools">
          <section className="panel">
            <h2>Kirim ke klien</h2>
            {live ? (
              <>
                <label htmlFor="inv-link">Link aktif sampai {fmtDate(inv.share_expires_at, true)}</label>
                <input id="inv-link" readOnly value={url} />
                <div className="actions">
                  <a className="btn small" href={wa} target="_blank" rel="noopener noreferrer"><Icon name="chat" />Kirim via WhatsApp</a>
                  <form action={revokeLinkAction}>{id}<Submit className="small danger" pendingText="Mencabut…" confirmText="Cabut link ini? Klien nggak bisa buka lagi.">Cabut link</Submit></form>
                </div>
              </>
            ) : (
              <form action={linkAction}>{id}
                <p className="muted" style={{ margin: "0 0 12px" }}>Klien buka invoice lewat link, bisa langsung simpan PDF.</p>
                <Submit className="small" pendingText="Membuat…" disabled={inv.status === "batal"}><Icon name="link" />Bikin link klien</Submit>
              </form>
            )}
          </section>
          <section className="panel">
            <h2>Status</h2>
            <form action={statusAction} className="row">{id}
              <select name="status" defaultValue={inv.status} aria-label="Status invoice" style={{ flex: 1, minWidth: 140 }}>
                {Object.entries(INVOICE_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <Submit className="small ghost" pendingText="Menyimpan…">Simpan</Submit>
            </form>
            {inv.status === "draf" && (
              <form action={deleteInvoiceAction} className="actions">{id}
                <Submit className="small danger" pendingText="Menghapus…" confirmText={`Hapus ${inv.no}? Nggak bisa dibalikin.`}><Icon name="trash" />Hapus draf</Submit>
              </form>
            )}
          </section>
        </div>

        {choices.length > 0 && (
          <details className="disc">
            <summary><Icon name="photo" />Foto dokumentasi ({inv.photos.length})</summary>
            <form action={photosAction} className="disc-b">{id}
              <div className="inv-pick">
                {choices.map((f) => (
                  <label key={f.id} className="inv-pk">
                    <input type="checkbox" name="photo" value={f.id} defaultChecked={inv.photos.includes(f.id)} />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/files/${f.id}`} alt="" loading="lazy" />
                    <span>{f.name}</span>
                  </label>
                ))}
              </div>
              <div className="actions"><Submit pendingText="Menyimpan…">Simpan foto</Submit><span className="muted">Maksimal {MAX_INVOICE_PHOTOS}</span></div>
            </form>
          </details>
        )}
      </div>

      <InvoiceSheet inv={inv} profile={profile} photoSrc={(f) => `/files/${f}`} />
    </>
  );
}

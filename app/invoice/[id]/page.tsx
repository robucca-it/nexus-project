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
import { deleteInvoiceAction, linkAction, photosAction, revokeLinkAction, statusAction } from "../actions";
import { getT } from "@/lib/i18nServer";

type Props = { params: Promise<{ id: string }>; searchParams: SearchParams };

// Judul halaman = nama berkas default saat disimpan sebagai PDF dari dialog cetak.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const inv = getInvoice(db(), Number((await params).id));
  return { title: inv ? inv.code : "Invoice" };
}

export default async function InvoicePage({ params, searchParams }: Props) {
  const t = await getT();
  const user = await requireUser();
  const conn = db();
  const inv = getInvoice(conn, Number((await params).id));
  if (!inv || !canAccess(user, inv.agency)) notFound();
  const profile = getProfile(conn, inv.agency, inv.profile_id);
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const live = linkActive(inv);
  const url = live ? `${proto}://${host}/review/invoice/${inv.share_token}` : "";
  const wa = live ? `https://wa.me/?text=${encodeURIComponent(t(`Berikut kami sampaikan invoice ${inv.no} dari ${AGENCIES[inv.agency]} sebesar ${fmtRp(inv.totals.due)}:\n${url}`, `Please find invoice ${inv.no} from ${AGENCIES[inv.agency]} for ${fmtRp(inv.totals.due)}:\n${url}`))}` : "";
  const choices = inv.project_id && objectStore() ? photoChoices(conn, inv.project_id) : [];
  const id = <input type="hidden" name="id" value={inv.id} />;

  return (
    <>
      <div className="noprint">
        <PageHeader wide back={{ href: "/invoice", label: t("Invoice", "Invoices") }} title={inv.no}
          sub={<><AgencyTag agency={inv.agency} /><StatusTag status={inv.status} label={t(INVOICE_STATUSES[inv.status])} />
            {inv.project_id && <Link href={`/projects/${inv.project_id}`}>{inv.project_code} · {inv.project_title}</Link>}</>}>
          <Link href={`/invoice/${inv.id}/edit`} className="btn ghost small">{t("Ubah", "Edit")}</Link>
          <PrintButton ghost>{t("Cetak", "Print")}</PrintButton>
          <a className="btn small" href={`/invoice/${inv.id}/pdf?unduh=1`} download><Icon name="download" />{t("Unduh PDF", "Download PDF")}</a>
        </PageHeader>
        <Flash searchParams={searchParams} />
        {!profileReady(profile) && <div className="alert err">{t("Rekening ", "Bank details for ")}{AGENCIES[inv.agency]}{t(" belum diisi, sehingga informasi pembayaran kosong. ", " are not set, so the payment information is blank. ")}<Link href="/invoice/pengaturan">{t("Lengkapi rekening", "Add bank details")}</Link></div>}

        <div className="inv-tools">
          <section className="panel">
            <h2>{t("Kirim ke klien", "Send to client")}</h2>
            {live ? (
              <>
                <label htmlFor="inv-link">{t("Tautan berlaku hingga ", "Link valid until ")}{t.date(inv.share_expires_at, true)}</label>
                <input id="inv-link" readOnly value={url} />
                <div className="actions">
                  <a className="btn small" href={wa} target="_blank" rel="noopener noreferrer"><Icon name="chat" />{t("Kirim melalui WhatsApp", "Send via WhatsApp")}</a>
                  <form action={revokeLinkAction}>{id}<Submit className="small danger" pendingText={t("Mencabut…", "Revoking…")} confirmText={t("Cabut tautan ini? Klien tidak akan dapat membukanya lagi.", "Revoke this link? The client will no longer be able to open it.")}>{t("Cabut tautan", "Revoke link")}</Submit></form>
                </div>
              </>
            ) : (
              <form action={linkAction}>{id}
                <p className="muted" style={{ margin: "0 0 12px" }}>{t("Klien dapat membuka invoice melalui tautan dan menyimpannya sebagai PDF.", "The client can open the invoice through the link and save it as a PDF.")}</p>
                <Submit className="small" pendingText={t("Membuat…", "Creating…")} disabled={inv.status === "batal"}><Icon name="link" />{t("Buat tautan klien", "Create client link")}</Submit>
              </form>
            )}
          </section>
          <section className="panel">
            <h2>Status</h2>
            <form action={statusAction} className="row">{id}
              <select name="status" defaultValue={inv.status} aria-label={t("Status invoice", "Invoice status")} style={{ flex: 1, minWidth: 140 }}>
                {Object.entries(INVOICE_STATUSES).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}
              </select>
              <Submit className="small ghost" pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit>
            </form>
            {inv.status === "draf" && (
              <form action={deleteInvoiceAction} className="actions">{id}
                <Submit className="small danger" pendingText={t("Menghapus…", "Deleting…")} confirmText={t(`Hapus ${inv.no}? Tindakan ini tidak dapat dibatalkan.`, `Delete ${inv.no}? This cannot be undone.`)}><Icon name="trash" />{t("Hapus draf", "Delete draft")}</Submit>
              </form>
            )}
          </section>
        </div>

        {choices.length > 0 && (
          <details className="disc">
            <summary><Icon name="photo" />{t("Foto dokumentasi (", "Documentation photos (")}{inv.photos.length})</summary>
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
              <div className="actions"><Submit pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan foto", "Save photos")}</Submit><span className="muted">{t("Maksimal ", "Up to ")}{MAX_INVOICE_PHOTOS}</span></div>
            </form>
          </details>
        )}
      </div>

      <InvoiceSheet inv={inv} profile={profile} photoSrc={(f) => `/files/${f}`} />
    </>
  );
}

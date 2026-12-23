import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { getPettyEntry, mayEditCategories, mayEditPetty } from "@/lib/pettyCash";
import { MAX_RECEIPTS, MAX_RECEIPT_BYTES, RECEIPT_ACCEPT, receiptsFor } from "@/lib/pettyReceipts";
import { previewKind } from "@/lib/files";
import { objectStore } from "@/lib/storage";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { PageHeader } from "@/lib/ui/Page";
import { ReceiptUpload } from "@/lib/ui/PettyReceipts";
import { ReceiptPreview } from "@/lib/ui/ReceiptPreview";
import { Submit } from "@/lib/ui/Submit";
import { todayWIB } from "@/lib/util";
import { deletePettyAction, deleteReceiptAction, updatePettyAction } from "../actions";
import { PettyFields, projectOptions } from "../fields";
import { getT, pageTitle } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

export const generateMetadata = pageTitle(m("Ubah kas kecil", "Edit petty cash"));

export default async function EditPettyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const conn = db();
  const e = getPettyEntry(conn, Number((await params).id));
  if (!e || !canAccess(user, e.agency) || !mayEditPetty(user, e)) notFound();
  const receipts = receiptsFor(conn, [e.id]).get(e.id) ?? [];
  const storage = objectStore() !== null;
  return (
    <>
      <PageHeader back={{ href: `/petty-cash?bulan=${e.entry_date.slice(0, 7)}`, label: t("Kas kecil", "Petty cash") }} title={t("Ubah transaksi", "Edit transaction")} sub={e.creator ? t(`Dicatat oleh ${e.creator}`, `Recorded by ${e.creator}`) : undefined} />
      <Flash searchParams={searchParams} />
      <form className="panel" action={updatePettyAction} key={`${e.entry_date}|${e.kind}|${e.amount}|${e.category}|${e.project_id}`}>
        <input type="hidden" name="id" value={e.id} />
        <PettyFields conn={conn} e={e} today={todayWIB()} projects={projectOptions(conn, e.agency)} n="e" editCategories={mayEditCategories(user)} />
        <div className="actions">
          <Submit pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit>
          <Submit className="danger" formAction={deletePettyAction} formNoValidate confirmText={t(`Hapus "${e.description}"${receipts.length ? " beserta buktinya" : ""}? Tindakan ini tidak dapat dibatalkan.`, `Delete "${e.description}"${receipts.length ? " and its receipts" : ""}? This cannot be undone.`)}>{t("Hapus", "Delete")}</Submit>
        </div>
      </form>
      <section className="panel" aria-labelledby="bukti" data-drop={t("Bukti transaksi", "Receipts")}>
        <h2 id="bukti">{t("Bukti transaksi", "Receipts")}</h2>
        {receipts.length > 0 && (
          <div className="pc-rcpts">
            {receipts.map((b) => (
              <div key={b.id} className="pc-rcpt">
                <ReceiptPreview id={b.id} name={b.name} mime={b.mime} className="pc-thumb" title={b.name}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- object storage lewat URL bertanda tangan */}
                  {previewKind(b.mime) === "image" ? <img src={`/petty-cash/bukti/${b.id}`} alt={b.name} loading="lazy" /> : <Icon name="receipt" />}
                </ReceiptPreview>
                <form action={deleteReceiptAction} className="row">
                  <span title={b.name}>{b.name}</span>
                  <input type="hidden" name="receipt" value={b.id} />
                  <Submit className="ib" aria-label={t(`Hapus bukti ${b.name}`, `Delete receipt ${b.name}`)} title={t("Hapus", "Delete")} confirmText={t(`Hapus bukti "${b.name}"? Tindakan ini tidak dapat dibatalkan.`, `Delete receipt "${b.name}"? This cannot be undone.`)}><Icon name="trash" /></Submit>
                </form>
              </div>
            ))}
          </div>
        )}
        {storage
          ? <ReceiptUpload entryId={e.id} accept={RECEIPT_ACCEPT} maxBytes={MAX_RECEIPT_BYTES} left={MAX_RECEIPTS - receipts.length} />
          : <p className="muted">{t("Penyimpanan belum aktif.", "Storage is not enabled.")}</p>}
      </section>
    </>
  );
}

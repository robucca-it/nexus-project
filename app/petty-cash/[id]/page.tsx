import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { getPettyEntry, mayEditPetty } from "@/lib/pettyCash";
import { MAX_RECEIPTS, MAX_RECEIPT_BYTES, RECEIPT_ACCEPT, receiptsFor } from "@/lib/pettyReceipts";
import { previewKind } from "@/lib/files";
import { objectStore } from "@/lib/storage";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { PageHeader } from "@/lib/ui/Page";
import { ReceiptUpload } from "@/lib/ui/PettyReceipts";
import { Submit } from "@/lib/ui/Submit";
import { todayWIB } from "@/lib/util";
import { deletePettyAction, deleteReceiptAction, updatePettyAction } from "../actions";
import { PettyFields, projectOptions } from "../fields";

export const metadata = { title: "Edit petty cash · Narta Dev" };

export default async function EditPettyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const conn = db();
  const e = getPettyEntry(conn, Number((await params).id));
  if (!e || !canAccess(user, e.agency) || !mayEditPetty(user, e)) notFound();
  const receipts = receiptsFor(conn, [e.id]).get(e.id) ?? [];
  const storage = objectStore() !== null;
  return (
    <>
      <PageHeader back={{ href: `/petty-cash?bulan=${e.entry_date.slice(0, 7)}`, label: "Petty cash" }} title="Edit catatan" sub={e.creator ? `Dicatat ${e.creator}` : undefined} />
      <Flash searchParams={searchParams} />
      <form className="panel" action={updatePettyAction} key={`${e.entry_date}|${e.kind}|${e.amount}|${e.category}|${e.project_id}`}>
        <input type="hidden" name="id" value={e.id} />
        <PettyFields e={e} today={todayWIB()} projects={projectOptions(conn, e.agency)} n="e" />
        <div className="actions">
          <Submit pendingText="Menyimpan…">Simpan</Submit>
          <Submit className="danger" formAction={deletePettyAction} formNoValidate confirmText={`Hapus "${e.description}"${receipts.length ? " beserta buktinya" : ""}? Nggak bisa dibalikin.`}>Hapus</Submit>
        </div>
      </form>
      <section className="panel" aria-labelledby="bukti">
        <h2 id="bukti">Bukti</h2>
        {receipts.length > 0 && (
          <div className="pc-rcpts">
            {receipts.map((b) => (
              <div key={b.id} className="pc-rcpt">
                <a href={`/petty-cash/bukti/${b.id}`} target="_blank" rel="noopener" title={b.name}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- object storage lewat URL bertanda tangan */}
                  {previewKind(b.mime) === "image" ? <img src={`/petty-cash/bukti/${b.id}`} alt={b.name} loading="lazy" /> : <Icon name="receipt" />}
                </a>
                <form action={deleteReceiptAction} className="row">
                  <span title={b.name}>{b.name}</span>
                  <input type="hidden" name="receipt" value={b.id} />
                  <Submit className="ib" aria-label={`Hapus bukti ${b.name}`} title="Hapus" confirmText={`Hapus bukti "${b.name}"? Nggak bisa dibalikin.`}><Icon name="trash" /></Submit>
                </form>
              </div>
            ))}
          </div>
        )}
        {storage
          ? <ReceiptUpload entryId={e.id} accept={RECEIPT_ACCEPT} maxBytes={MAX_RECEIPT_BYTES} left={MAX_RECEIPTS - receipts.length} />
          : <p className="muted">Storage belum aktif.</p>}
      </section>
    </>
  );
}

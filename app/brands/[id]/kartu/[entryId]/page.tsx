import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { BRAND_CATEGORIES, MAX_BODY, MAX_TITLE, canManageBrand, entryHistory, getBrand, listEntries } from "@/lib/brands";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { EntryTag, RevisionMeta, SourceFields } from "../../../ui";
import { archiveEntryAction, decideRevisionAction, proposeRevisionAction } from "../../../actions";

export default async function EntryPage({ params, searchParams }: { params: Promise<{ id: string; entryId: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id, entryId } = await params;
  const conn = db();
  const brand = getBrand(conn, user, Number(id));
  if (!brand) notFound();
  // Kartu dicari di dalam brand ini saja: id kartu brand lain di URL dianggap tidak ada.
  const entry = listEntries(conn, user, brand.id).find((e) => e.id === Number(entryId));
  if (!entry) notFound();
  const history = entryHistory(conn, user, entry.id);
  const manage = canManageBrand(user, brand.agency);
  const editable = !brand.archived_at && entry.status !== "arsip";
  const pendingHead = entry.head.decision === null;
  const label = BRAND_CATEGORIES[entry.category]?.label ?? entry.category;

  return (
    <>
      <PageHeader back={{ href: `/brands/${brand.id}?tab=pengetahuan`, label: brand.name }} title={entry.head.title}
        sub={<><AgencyTag agency={brand.agency} /><span>{label}</span><EntryTag status={entry.status} /></>} />
      <Flash searchParams={searchParams} />

      {entry.verified && entry.status !== "arsip" && (
        <div className="panel">
          <div className="ph2"><h2>Versi resmi</h2><span className="muted">Inilah yang dibaca AI</span></div>
          <p className="bm-body">{entry.verified.body}</p>
          <RevisionMeta r={entry.verified} />
        </div>
      )}

      {pendingHead && (
        <div className="panel">
          <div className="ph2"><h2>{entry.verified ? "Perubahan menunggu persetujuan" : "Draf menunggu persetujuan"}</h2>{entry.head.ai_generated ? <span className="tag ai">AI</span> : null}</div>
          <p className="bm-body">{entry.head.body}</p>
          <RevisionMeta r={entry.head} />
          {manage && editable && (
            <form action={decideRevisionAction} className="actions">
              <input type="hidden" name="brand_id" value={brand.id} /><input type="hidden" name="entry_id" value={entry.id} />
              <input type="hidden" name="revision_id" value={entry.head.id} /><input type="hidden" name="from" value="kartu" />
              <Submit name="decision" value="setujui" className="small" pendingText="Menyetujui"><Icon name="check" />Setujui</Submit>
              <Submit name="decision" value="tolak" className="small ghost" pendingText="Menolak">Tolak</Submit>
            </form>
          )}
        </div>
      )}

      {editable && (
        <details className="disc chev" open={entry.status === "ditolak"}>
          <summary><Icon name="chevron" />Sunting kartu<span className="muted">Disimpan sebagai versi baru yang menunggu persetujuan</span></summary>
          {/* key: setelah disimpan, form dipasang ulang dari versi terbaru (lihat catatan React 19 di narta-ui). */}
          <form className="disc-b" action={proposeRevisionAction} key={entry.head.id}>
            <input type="hidden" name="brand_id" value={brand.id} /><input type="hidden" name="entry_id" value={entry.id} />
            <input type="hidden" name="base_revision_id" value={entry.head.id} />
            <label htmlFor="r-title">Judul</label><input id="r-title" name="title" required maxLength={MAX_TITLE} defaultValue={entry.head.title} />
            <label htmlFor="r-body">Isi</label><textarea id="r-body" name="body" required maxLength={MAX_BODY} rows={8} defaultValue={entry.head.body} />
            <SourceFields kind={entry.head.source_kind === "asisten_ai" ? "manual" : entry.head.source_kind} sourceRef={entry.head.source_ref} />
            <label htmlFor="r-note">Alasan perubahan (opsional)</label><input id="r-note" name="note" maxLength={1000} />
            <div className="actions"><Submit pendingText="Menyimpan">Simpan perubahan</Submit></div>
          </form>
        </details>
      )}

      <div className="panel">
        <div className="ph2"><h2>Riwayat</h2><span className="muted num">{history.length} versi</span></div>
        <ol className="bm-list bm-hist">
          {history.map((r) => (
            <li key={r.id} className="bm-item">
              <div className="bm-h"><b>{r.title}</b>{r.id === entry.verified?.id && entry.status !== "arsip" && <span className="tag dot t-green">Resmi</span>}{!r.decision && <span className="tag dot t-orange">Menunggu</span>}{r.ai_generated ? <span className="tag ai">AI</span> : null}</div>
              <p className="bm-body bm-clip">{r.body}</p>
              <RevisionMeta r={r} />
            </li>
          ))}
        </ol>
      </div>

      {manage && !brand.archived_at && (
        <form action={archiveEntryAction} className="actions">
          <input type="hidden" name="brand_id" value={brand.id} /><input type="hidden" name="entry_id" value={entry.id} />
          <input type="hidden" name="archived" value={entry.status === "arsip" ? "0" : "1"} />
          {entry.status === "arsip"
            ? <Submit pendingText="Mengaktifkan">Aktifkan kartu lagi</Submit>
            : <Submit className="ghost danger" pendingText="Mengarsipkan" confirmText="Arsipkan kartu ini? AI berhenti membacanya. Riwayatnya tetap tersimpan.">Arsipkan kartu</Submit>}
        </form>
      )}
    </>
  );
}

import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { BRAND_CATEGORIES, canManageBrand, entryHistory, getBrand, listEntries } from "@/lib/brands";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { CardForm } from "../../../CardForm";
import { EntryTag, FORM_SOURCES, RevisionMeta } from "../../../ui";
import { archiveEntryAction, decideRevisionAction } from "../../../actions";

export default async function EntryPage({ params, searchParams }: { params: Promise<{ id: string; entryId: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id, entryId } = await params;
  const sp = await searchParams;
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
      <PageHeader back={{ href: `/brands/${brand.id}`, label: brand.name }} title={entry.head.title}
        sub={<><AgencyTag agency={brand.agency} />{label !== entry.head.title && <span>{label}</span>}<EntryTag status={entry.status} /></>} />
      <Flash searchParams={searchParams} />

      {entry.verified && entry.status !== "arsip" && (
        <div className="panel">
          <div className="ph2"><h2>Resmi</h2><span className="muted">Dibaca AI</span></div>
          <p className="bm-body">{entry.verified.body}</p>
          <RevisionMeta r={entry.verified} />
        </div>
      )}

      {pendingHead && (
        <div className="panel">
          <div className="ph2"><h2>{entry.verified ? "Perubahan menunggu" : "Menunggu"}</h2>{entry.head.ai_generated ? <span className="tag ai">AI</span> : null}</div>
          <p className="bm-body">{entry.head.body}</p>
          <RevisionMeta r={entry.head} />
          {manage && editable && (
            <form action={decideRevisionAction} className="actions">
              <input type="hidden" name="brand_id" value={brand.id} /><input type="hidden" name="entry_id" value={entry.id} />
              <input type="hidden" name="revision_id" value={entry.head.id} /><input type="hidden" name="from" value="kartu" />
              <Submit name="decision" value="setujui" className="small" pendingText="Menyetujui…"><Icon name="check" />Setujui</Submit>
              <Submit name="decision" value="tolak" className="small ghost" pendingText="Menolak…">Tolak</Submit>
            </form>
          )}
        </div>
      )}

      {editable && (
        // key: setelah disimpan, form ditutup dan dipasang ulang dari versi terbaru.
        <details className="disc chev" open={sp.edit === "1" || entry.status === "ditolak"} key={entry.head.id}>
          <summary><Icon name="chevron" />Edit kartu</summary>
          <div className="disc-b">
            <CardForm brandId={brand.id} canPublish={manage} sources={FORM_SOURCES}
              entry={{
                id: entry.id, base: entry.head.id,
                values: { title: entry.head.title, body: entry.head.body, source_kind: entry.head.source_kind === "asisten_ai" ? "manual" : entry.head.source_kind, source_ref: entry.head.source_ref ?? "", note: "" },
              }} />
          </div>
        </details>
      )}

      <details className="disc chev">
        <summary><Icon name="chevron" />Riwayat<span className="muted num">{history.length} versi</span></summary>
        <div className="disc-b">
          <ol className="bm-list bm-hist">
            {history.map((r) => (
              <li key={r.id} className="bm-item">
                <div className="bm-h"><b>{r.title}</b>{r.id === entry.verified?.id && entry.status !== "arsip" && <span className="tag dot t-green">Resmi</span>}{!r.decision && <span className="tag dot t-orange">Menunggu</span>}{r.ai_generated ? <span className="tag ai">AI</span> : null}</div>
                <p className="bm-body bm-clip">{r.body}</p>
                <RevisionMeta r={r} full />
              </li>
            ))}
          </ol>
        </div>
      </details>

      {manage && !brand.archived_at && (
        <form action={archiveEntryAction} className="actions">
          <input type="hidden" name="brand_id" value={brand.id} /><input type="hidden" name="entry_id" value={entry.id} />
          <input type="hidden" name="archived" value={entry.status === "arsip" ? "0" : "1"} />
          {entry.status === "arsip"
            ? <Submit pendingText="Mengaktifkan…">Aktifkan lagi</Submit>
            : <Submit className="ghost danger" pendingText="Mengarsipkan…" confirmText="Arsipkan kartu ini? AI nggak akan baca lagi.">Arsipkan kartu</Submit>}
        </form>
      )}
    </>
  );
}

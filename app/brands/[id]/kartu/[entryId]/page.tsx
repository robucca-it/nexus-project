import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { BRAND_CATEGORIES, entryTitle, canManageBrand, entryHistory, getBrand, listEntries } from "@/lib/brands";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { CardForm } from "../../../CardForm";
import { EntryTag, FORM_SOURCES, RevisionMeta } from "../../../ui";
import { archiveEntryAction, decideRevisionAction } from "../../../actions";
import { getT } from "@/lib/i18nServer";

export default async function EntryPage({ params, searchParams }: { params: Promise<{ id: string; entryId: string }>; searchParams: SearchParams }) {
  const t = await getT();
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
  const label = t(BRAND_CATEGORIES[entry.category]?.label ?? entry.category);
  const title = t(entryTitle(entry.category, entry.head.title));

  return (
    <>
      <PageHeader back={{ href: `/brands/${brand.id}`, label: brand.name }} title={title}
        sub={<><AgencyTag agency={brand.agency} />{label !== title && <span>{label}</span>}<EntryTag status={entry.status} /></>} />
      <Flash searchParams={searchParams} />

      {entry.verified && entry.status !== "arsip" && (
        <div className="panel">
          <div className="ph2"><h2>{t("Terverifikasi", "Verified")}</h2><span className="muted">{t("Digunakan AI", "Used by AI")}</span></div>
          <p className="bm-body">{entry.verified.body}</p>
          <RevisionMeta r={entry.verified} />
        </div>
      )}

      {pendingHead && (
        <div className="panel">
          <div className="ph2"><h2>{entry.verified ? t("Perubahan menunggu persetujuan", "Change pending approval") : t("Menunggu persetujuan", "Pending approval")}</h2>{entry.head.ai_generated ? <span className="tag ai">AI</span> : null}</div>
          <p className="bm-body">{entry.head.body}</p>
          <RevisionMeta r={entry.head} />
          {manage && editable && (
            <form action={decideRevisionAction} className="actions">
              <input type="hidden" name="brand_id" value={brand.id} /><input type="hidden" name="entry_id" value={entry.id} />
              <input type="hidden" name="revision_id" value={entry.head.id} /><input type="hidden" name="from" value="kartu" />
              <Submit name="decision" value="setujui" className="small" pendingText={t("Menyetujui…", "Approving…")}><Icon name="check" />{t("Setujui", "Approve")}</Submit>
              <Submit name="decision" value="tolak" className="small ghost" pendingText={t("Menolak…", "Rejecting…")}>{t("Tolak", "Reject")}</Submit>
            </form>
          )}
        </div>
      )}

      {editable && (
        // key: setelah disimpan, form ditutup dan dipasang ulang dari versi terbaru.
        <details className="disc chev" open={sp.edit === "1" || entry.status === "ditolak"} key={entry.head.id}>
          <summary><Icon name="chevron" />{t("Ubah kartu", "Edit card")}</summary>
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
        <summary><Icon name="chevron" />{t("Riwayat", "History")}<span className="muted num">{history.length}{t(" versi", history.length === 1 ? " version" : " versions")}</span></summary>
        <div className="disc-b">
          <ol className="bm-list bm-hist">
            {history.map((r) => (
              <li key={r.id} className="bm-item">
                <div className="bm-h"><b>{t(entryTitle(entry.category, r.title))}</b>{r.id === entry.verified?.id && entry.status !== "arsip" && <span className="tag dot t-green">{t("Terverifikasi", "Verified")}</span>}{!r.decision && <span className="tag dot t-orange">{t("Menunggu persetujuan", "Pending approval")}</span>}{r.ai_generated ? <span className="tag ai">AI</span> : null}</div>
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
            ? <Submit pendingText={t("Mengaktifkan…", "Activating…")}>{t("Aktifkan kembali", "Reactivate")}</Submit>
            : <Submit className="ghost danger" pendingText={t("Mengarsipkan…", "Archiving…")} confirmText={t("Arsipkan kartu ini? AI tidak akan menggunakannya lagi.", "Archive this card? The AI will no longer use it.")}>{t("Arsipkan kartu", "Archive card")}</Submit>}
        </form>
      )}
    </>
  );
}

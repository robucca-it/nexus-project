import Link from "next/link";
import { BRAND_CATEGORIES, entryTitle, ENTRY_STATUSES, SOURCE_KINDS, type EntryStatus, type QueuedRevision, type Revision } from "@/lib/brands";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { decideRevisionAction } from "./actions";
import { getT } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

// Potongan tampilan bersama halaman brand, halaman kartu, dan halaman Persetujuan.

const ENTRY_TONE: Record<EntryStatus, string> = { resmi: "green", menunggu: "green", draf: "orange", ditolak: "red", arsip: "gray" };

export async function EntryTag({ status }: { status: EntryStatus }) {
  const t = await getT();
  return (
    <>
      <span className={`tag dot t-${ENTRY_TONE[status]}`}>{t(ENTRY_STATUSES[status])}</span>
      {status === "menunggu" && <span className="tag dot t-orange">{t("Perubahan menunggu persetujuan", "Change pending approval")}</span>}
    </>
  );
}

/** Pilihan sumber untuk form kartu. Usulan Sora hanya diisi oleh sistem. */
export const FORM_SOURCES = Object.entries(SOURCE_KINDS).filter(([k]) => k !== "asisten_ai") as [string, string][];

const DECISION: Record<string, string> = { disetujui: m("Disetujui", "Approved"), ditolak: m("Ditolak", "Rejected"), diganti: m("Digantikan versi baru", "Superseded") };

/**
 * Asal sebuah versi dalam satu baris kecil. Sumber hanya disebut bila bukan tulisan tim biasa;
 * keputusan (siapa menyetujui, kapan) hanya di riwayat (full).
 */
export async function RevisionMeta({ r, full = false }: { r: Revision; full?: boolean }) {
  const t = await getT();
  const isUrl = !!r.source_ref && /^https?:\/\//i.test(r.source_ref);
  return (
    <p className="muted bm-meta">
      <span>{r.ai_generated ? t("Usulan Sora", "Suggested by Sora") : t("Ditulis", "Written")}{r.author ? t(` oleh ${r.author}`, ` by ${r.author}`) : ""}, {r.created_at}</span>
      {(r.source_ref || (r.source_kind !== "manual" && !r.ai_generated)) && (
        <span>{t("Sumber: ", "Source: ")}{r.ai_generated ? null : t(SOURCE_KINDS[r.source_kind] ?? r.source_kind)}{r.source_ref && <>{r.ai_generated ? "" : " · "}{isUrl ? <a href={r.source_ref} target="_blank" rel="noopener noreferrer nofollow">{r.source_ref}</a> : r.source_ref}</>}</span>
      )}
      {full && r.decision && <span>{t(DECISION[r.decision] ?? r.decision)}{r.decider ? t(` oleh ${r.decider}`, ` by ${r.decider}`) : ""}{r.decided_at ? `, ${r.decided_at}` : ""}</span>}
      {r.note && <span>{t("Alasan: ", "Reason: ")}{r.note}</span>}
    </p>
  );
}


/** Usulan kartu yang menunggu, dengan versi resminya sebagai pembanding. Tombol hanya untuk yang berhak (dicek lagi di server). */
export async function PendingList({ items, canDecide }: { items: QueuedRevision[]; canDecide: boolean }) {
  const t = await getT();
  return (
    <ul className="bm-list">
      {items.map((p) => (
        <li key={p.id} className="bm-item">
          <div className="bm-h">
            <span className="muted">{[p.brand, t(BRAND_CATEGORIES[p.category]?.label ?? p.category)].filter((x) => x !== t(entryTitle(p.category, p.title))).join(" · ")}</span>
            <Link href={`/brands/${p.brand_id}/kartu/${p.entry_id}`}><b>{t(entryTitle(p.category, p.title))}</b></Link>
            {p.ai_generated ? <span className="tag ai" title={t("Dibuat oleh AI, perlu diperiksa", "AI-generated, needs review")}>AI</span> : null}
            <span className="tag dot t-orange">{p.current ? t("Perubahan", "Change") : t("Kartu baru", "New card")}</span>
          </div>
          <div className={p.current ? "grid2 bm-cmp" : undefined}>
            {p.current && (
              <div><span className="muted">{t("Terverifikasi", "Verified")}</span><p className="bm-body">{p.current.body}</p></div>
            )}
            <div>{p.current && <span className="muted">{t("Usulan", "Suggestion")}</span>}<p className="bm-body">{p.body}</p></div>
          </div>
          <RevisionMeta r={p} />
          {canDecide && (
            <form action={decideRevisionAction} className="actions">
              <input type="hidden" name="brand_id" value={p.brand_id} />
              <input type="hidden" name="revision_id" value={p.id} />
              <Submit name="decision" value="setujui" className="small" pendingText={t("Menyetujui…", "Approving…")}><Icon name="check" />{t("Setujui", "Approve")}</Submit>
              <Submit name="decision" value="tolak" className="small ghost" pendingText={t("Menolak…", "Rejecting…")}>{t("Tolak", "Reject")}</Submit>
              <Link href={`/brands/${p.brand_id}/kartu/${p.entry_id}?edit=1`} className="btn ghost small">{t("Ubah terlebih dahulu", "Edit first")}</Link>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}

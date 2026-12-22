import Link from "next/link";
import { BRAND_CATEGORIES, ENTRY_STATUSES, SOURCE_KINDS, type EntryStatus, type QueuedRevision, type Revision } from "@/lib/brands";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { decideRevisionAction } from "./actions";

// Potongan tampilan bersama halaman brand, halaman kartu, dan menu Persetujuan.

const ENTRY_TONE: Record<EntryStatus, string> = { resmi: "green", menunggu: "green", draf: "orange", ditolak: "red", arsip: "gray" };

export function EntryTag({ status }: { status: EntryStatus }) {
  return (
    <>
      <span className={`tag dot t-${ENTRY_TONE[status]}`}>{ENTRY_STATUSES[status]}</span>
      {status === "menunggu" && <span className="tag dot t-orange">Perubahan menunggu</span>}
    </>
  );
}

/** Pilihan sumber untuk form kartu. Usulan Sora hanya diisi oleh sistem. */
export const FORM_SOURCES = Object.entries(SOURCE_KINDS).filter(([k]) => k !== "asisten_ai") as [string, string][];

const DECISION: Record<string, string> = { disetujui: "Disetujui", ditolak: "Ditolak", diganti: "Diganti versi baru" };

/**
 * Asal sebuah versi dalam satu baris kecil. Sumber hanya disebut bila bukan tulisan tim biasa;
 * keputusan (siapa menyetujui, kapan) hanya di riwayat (full).
 */
export function RevisionMeta({ r, full = false }: { r: Revision; full?: boolean }) {
  const isUrl = !!r.source_ref && /^https?:\/\//i.test(r.source_ref);
  return (
    <p className="muted bm-meta">
      <span>{r.ai_generated ? "Usulan Sora" : "Ditulis"}{r.author ? ` oleh ${r.author}` : ""}, {r.created_at}</span>
      {(r.source_ref || (r.source_kind !== "manual" && !r.ai_generated)) && (
        <span>Sumber: {r.ai_generated ? null : SOURCE_KINDS[r.source_kind] ?? r.source_kind}{r.source_ref && <>{r.ai_generated ? "" : " · "}{isUrl ? <a href={r.source_ref} target="_blank" rel="noopener noreferrer nofollow">{r.source_ref}</a> : r.source_ref}</>}</span>
      )}
      {full && r.decision && <span>{DECISION[r.decision]}{r.decider ? ` oleh ${r.decider}` : ""}{r.decided_at ? `, ${r.decided_at}` : ""}</span>}
      {r.note && <span>Alasan: {r.note}</span>}
    </p>
  );
}


/** Usulan kartu yang menunggu, dengan versi resminya sebagai pembanding. Tombol hanya untuk yang berhak (dicek lagi di server). */
export function PendingList({ items, canDecide }: { items: QueuedRevision[]; canDecide: boolean }) {
  return (
    <ul className="bm-list">
      {items.map((p) => (
        <li key={p.id} className="bm-item">
          <div className="bm-h">
            <span className="muted">{[p.brand, BRAND_CATEGORIES[p.category]?.label ?? p.category].filter((x) => x !== p.title).join(" · ")}</span>
            <Link href={`/brands/${p.brand_id}/kartu/${p.entry_id}`}><b>{p.title}</b></Link>
            {p.ai_generated ? <span className="tag ai" title="Dari AI, cek dulu">AI</span> : null}
            <span className="tag dot t-orange">{p.current ? "Perubahan" : "Kartu baru"}</span>
          </div>
          <div className={p.current ? "grid2 bm-cmp" : undefined}>
            {p.current && (
              <div><span className="muted">Resmi</span><p className="bm-body">{p.current.body}</p></div>
            )}
            <div>{p.current && <span className="muted">Usulan</span>}<p className="bm-body">{p.body}</p></div>
          </div>
          <RevisionMeta r={p} />
          {canDecide && (
            <form action={decideRevisionAction} className="actions">
              <input type="hidden" name="brand_id" value={p.brand_id} />
              <input type="hidden" name="revision_id" value={p.id} />
              <Submit name="decision" value="setujui" className="small" pendingText="Menyetujui…"><Icon name="check" />Setujui</Submit>
              <Submit name="decision" value="tolak" className="small ghost" pendingText="Menolak…">Tolak</Submit>
              <Link href={`/brands/${p.brand_id}/kartu/${p.entry_id}?edit=1`} className="btn ghost small">Edit dulu</Link>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}

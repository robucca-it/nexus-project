import { ENTRY_STATUSES, SOURCE_KINDS, type EntryStatus, type Revision } from "@/lib/brands";

// Potongan tampilan bersama halaman brand dan halaman kartu.

const ENTRY_TONE: Record<EntryStatus, string> = { resmi: "green", menunggu: "orange", draf: "gray", ditolak: "red", arsip: "gray" };

export function EntryTag({ status }: { status: EntryStatus }) {
  return <span className={`tag dot t-${ENTRY_TONE[status]}`}>{ENTRY_STATUSES[status]}</span>;
}

const DECISION: Record<string, string> = { disetujui: "Disetujui", ditolak: "Ditolak", diganti: "Diganti versi lebih baru" };

/** Sumber, penulis, dan keputusan sebuah versi dalam satu baris kecil. */
export function RevisionMeta({ r }: { r: Revision }) {
  const src = SOURCE_KINDS[r.source_kind] ?? r.source_kind;
  const isUrl = !!r.source_ref && /^https?:\/\//i.test(r.source_ref);
  return (
    <p className="muted bm-meta">
      <span>Sumber: {src}{r.source_ref && <>{" · "}{isUrl ? <a href={r.source_ref} target="_blank" rel="noopener noreferrer nofollow">{r.source_ref}</a> : r.source_ref}</>}</span>
      <span>{r.ai_generated ? "Diusulkan AI" : "Ditulis"}{r.author ? ` oleh ${r.author}` : ""}, {r.created_at}</span>
      {r.decision && <span>{DECISION[r.decision]}{r.decider ? ` oleh ${r.decider}` : ""}{r.decided_at ? `, ${r.decided_at}` : ""}</span>}
      {r.note && <span>Catatan: {r.note}</span>}
    </p>
  );
}

export function SourceFields({ kind, sourceRef }: { kind?: string; sourceRef?: string | null }) {
  return (
    <div className="grid2">
      <div><label htmlFor="e-src">Sumber</label>
        <select id="e-src" name="source_kind" required defaultValue={kind ?? "manual"}>
          {Object.entries(SOURCE_KINDS).filter(([k]) => k !== "asisten_ai" || kind === "asisten_ai").map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select></div>
      <div><label htmlFor="e-ref">Rujukan sumber (opsional)</label><input id="e-ref" name="source_ref" maxLength={500} defaultValue={sourceRef ?? ""} placeholder="Nama dokumen, tautan, atau siapa yang menyampaikan" /></div>
    </div>
  );
}

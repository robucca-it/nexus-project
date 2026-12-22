import Link from "next/link";
import { BRAND_CATEGORIES, ENTRY_STATUSES, SOURCE_KINDS, type EntryStatus, type PendingRevision, type Revision } from "@/lib/brands";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { decideRevisionAction } from "./actions";

// Potongan tampilan bersama halaman brand, halaman kartu, dan halaman Persetujuan.

const ENTRY_TONE: Record<EntryStatus, string> = { resmi: "green", menunggu: "orange", draf: "gray", ditolak: "red", arsip: "gray" };

export function EntryTag({ status }: { status: EntryStatus }) {
  return <span className={`tag dot t-${ENTRY_TONE[status]}`}>{ENTRY_STATUSES[status]}</span>;
}

const DECISION: Record<string, string> = { disetujui: "Disetujui", ditolak: "Ditolak", diganti: "Diganti versi baru" };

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
      <div><label htmlFor="e-ref">Rujukan (opsional)</label><input id="e-ref" name="source_ref" maxLength={500} defaultValue={sourceRef ?? ""} placeholder="Dokumen, link, atau siapa" /></div>
    </div>
  );
}

type PendingItem = PendingRevision & { brand_id: number; brand?: string };

/** Usulan kartu yang menunggu, dengan versi resminya sebagai pembanding. Tombol hanya untuk yang berhak (dicek lagi di server). */
export function PendingList({ items, canDecide, from }: { items: PendingItem[]; canDecide: boolean; from: "persetujuan" | "brand" }) {
  return (
    <ul className="bm-list">
      {items.map((p) => (
        <li key={p.id} className="bm-item">
          <div className="bm-h">
            <span className="muted">{p.brand ? `${p.brand} · ` : ""}{BRAND_CATEGORIES[p.category]?.label ?? p.category}</span>
            <Link href={`/brands/${p.brand_id}/kartu/${p.entry_id}`}><b>{p.title}</b></Link>
            {p.ai_generated ? <span className="tag ai" title="Dari AI, cek dulu">AI</span> : null}
            <span className="tag dot t-orange">{p.current ? "Perubahan" : "Kartu baru"}</span>
          </div>
          <div className={p.current ? "grid2 bm-cmp" : undefined}>
            {p.current && (
              <div><span className="muted">Versi resmi</span><p className="bm-body">{p.current.body}</p></div>
            )}
            <div>{p.current && <span className="muted">Usulan</span>}<p className="bm-body">{p.body}</p></div>
          </div>
          <RevisionMeta r={p} />
          {canDecide && (
            <form action={decideRevisionAction} className="actions">
              <input type="hidden" name="brand_id" value={p.brand_id} />
              <input type="hidden" name="revision_id" value={p.id} />
              <input type="hidden" name="from" value={from} />
              <Submit name="decision" value="setujui" className="small" pendingText="Menyetujui…"><Icon name="check" />Setujui</Submit>
              <Submit name="decision" value="tolak" className="small ghost" pendingText="Menolak…">Tolak</Submit>
              <Link href={`/brands/${p.brand_id}/kartu/${p.entry_id}`} className="btn ghost small">Edit dulu</Link>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}

"use client";

import { useActionState, useId } from "react";
import { Submit } from "@/lib/ui/Submit";
import { saveCardAction } from "./actions";

export type CardValues = { title: string; body: string; source_kind: string; source_ref: string; note: string };
/** Hasil simpan yang gagal: ketikan dikembalikan, dan bila bentrok, versi terbaru yang disimpan orang lain. */
export type CardState = { n: number; error: string; values: CardValues; latest: { id: number; title: string; body: string; by: string } | null } | null;

type Props = {
  brandId: number;
  /** Admin divisi boleh langsung meresmikan (dicek lagi di server). */
  canPublish: boolean;
  sources: [string, string][];
  /** Kartu baru: satu kategori tetap, atau daftar untuk dipilih. */
  category?: { key: string; label: string; hint?: string };
  groups?: { label: string; items: [string, string][] }[];
  /** Kartu yang diubah, beserta versi yang sedang dibuka. */
  entry?: { id: number; base: number; values: CardValues };
};

const EMPTY: CardValues = { title: "", body: "", source_kind: "manual", source_ref: "", note: "" };

/** Form kartu brand, baru maupun perubahan. Yang wajib hanya isi; judul dan sumber ada di Detail. */
export function CardForm({ brandId, canPublish, sources, category, groups, entry }: Props) {
  const [state, action] = useActionState<CardState, FormData>(saveCardAction, null);
  const id = useId();
  const v = state?.values ?? entry?.values ?? EMPTY;
  const latest = state?.latest ?? null;
  const body = (
    <textarea id={`${id}b`} name="body" required maxLength={8000} rows={entry ? 8 : 4} defaultValue={v.body} placeholder={category?.hint} aria-label={category?.label} />
  );
  return (
    // key: React mengosongkan form setelah action; form dipasang ulang supaya ketikan yang dikembalikan tampil.
    <form action={action} key={state?.n ?? 0} className="bm-form">
      {state && <div className="alert err" role="alert">{latest ? `${state.error} Ketikanmu belum tersimpan.` : state.error}</div>}
      <input type="hidden" name="brand_id" value={brandId} />
      {entry && <input type="hidden" name="entry_id" value={entry.id} />}
      {entry && <input type="hidden" name="base_revision_id" value={latest?.id ?? entry.base} />}
      {category && <input type="hidden" name="category" value={category.key} />}
      {groups && (
        <>
          <label htmlFor={`${id}c`}>Kategori</label>
          <select id={`${id}c`} name="category" required defaultValue="">
            <option value="" disabled>Pilih kategori</option>
            {groups.map((g) => <optgroup key={g.label} label={g.label}>{g.items.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</optgroup>)}
          </select>
        </>
      )}
      {latest ? (
        <div className="grid2 bm-cmp">
          <div><span className="muted">Versi terbaru, {latest.by}</span><p className="bm-body">{latest.body}</p></div>
          <div><label className="muted" htmlFor={`${id}b`}>Ketikanmu</label>{body}</div>
        </div>
      ) : (
        <>{!category && <label htmlFor={`${id}b`}>Isi</label>}{body}</>
      )}
      <details className="bm-more">
        <summary>Detail</summary>
        <div className="grid2">
          <div><label htmlFor={`${id}t`}>Judul</label><input id={`${id}t`} name="title" maxLength={200} defaultValue={v.title} placeholder={category?.label ?? "Sama dengan kategori"} /></div>
          <div><label htmlFor={`${id}s`}>Sumber</label>
            <select id={`${id}s`} name="source_kind" defaultValue={v.source_kind}>{sources.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          <div><label htmlFor={`${id}r`}>Rujukan</label><input id={`${id}r`} name="source_ref" maxLength={500} defaultValue={v.source_ref} placeholder="Dokumen, link, atau siapa" /></div>
          {entry && <div><label htmlFor={`${id}n`}>Alasan</label><input id={`${id}n`} name="note" maxLength={1000} defaultValue={v.note} /></div>}
        </div>
      </details>
      <div className="actions">
        {canPublish && <Submit name="mode" value="resmi" pendingText="Menyimpan…">Simpan &amp; resmikan</Submit>}
        <Submit className={canPublish ? "ghost" : undefined} name="mode" value="tunggu" pendingText="Menyimpan…">{canPublish ? "Simpan dulu" : "Simpan"}</Submit>
      </div>
    </form>
  );
}

/** Baris kategori yang masih kosong: ditekan, kolom isinya terbuka dan siap diketik. */
export function FillRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <details className="bm-fill" onToggle={(e) => { if (e.currentTarget.open) e.currentTarget.querySelector("textarea")?.focus(); }}>
      <summary><b>{label}</b><span>Isi</span></summary>
      {children}
    </details>
  );
}

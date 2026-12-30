"use client";

import { useActionState, useId } from "react";
import { Submit } from "@/lib/ui/Submit";
import { saveCardAction } from "./actions";
import { useT } from "@/lib/ui/Lang";
import { Toast } from "@/lib/ui/Toast";

export type CardValues = { title: string; body: string; source_kind: string; source_ref: string; note: string };
/** Hasil simpan yang gagal: ketikan dikembalikan, dan bila bentrok, versi terbaru yang disimpan orang lain. */
export type CardState = { n: number; error: string; values: CardValues; latest: { id: number; title: string; body: string; by: string } | null } | null;

type Props = {
  brandId: number;
  /** Admin divisi boleh langsung meresmikan (dicek lagi di server). */
  canPublish: boolean;
  sources: [string, string][];
  /** Kartu yang diubah, beserta versi yang sedang dibuka. */
  entry: { id: number; base: number; values: CardValues };
};

/** Form koreksi kartu brand. Yang wajib hanya isi; judul dan sumber ada di Detail. */
export function CardForm({ brandId, canPublish, sources, entry }: Props) {
  const t = useT();
  const [state, action] = useActionState<CardState, FormData>(saveCardAction, null);
  const id = useId();
  const v = state?.values ?? entry.values;
  const latest = state?.latest ?? null;
  const body = (
    <textarea id={`${id}b`} name="body" required maxLength={8000} rows={8} defaultValue={v.body} />
  );
  return (
    // key: React mengosongkan form setelah action; form dipasang ulang supaya ketikan yang dikembalikan tampil.
    <form action={action} key={state?.n ?? 0} className="bm-form">
      {state && <Toast on={state}>{latest ? t(`${state.error} Teks Anda belum tersimpan.`, `${state.error} Your text has not been saved.`) : state.error}</Toast>}
      <input type="hidden" name="brand_id" value={brandId} />
      <input type="hidden" name="entry_id" value={entry.id} />
      <input type="hidden" name="base_revision_id" value={latest?.id ?? entry.base} />
      {latest ? (
        <div className="grid2 bm-cmp">
          <div><span className="muted">{t("Versi terbaru, ", "Latest version, ")}{latest.by}</span><p className="bm-body">{latest.body}</p></div>
          <div><label className="muted" htmlFor={`${id}b`}>{t("Teks Anda", "Your text")}</label>{body}</div>
        </div>
      ) : (
        <><label htmlFor={`${id}b`}>{t("Isi", "Content")}</label>{body}</>
      )}
      <details className="bm-more">
        <summary>{t("Detail", "Details")}</summary>
        <div className="grid2">
          <div><label htmlFor={`${id}t`}>{t("Judul", "Title")}</label><input id={`${id}t`} name="title" maxLength={200} defaultValue={v.title} placeholder={t("Sama dengan kategori", "Same as category")} /></div>
          <div><label htmlFor={`${id}s`}>{t("Sumber", "Source")}</label>
            <select id={`${id}s`} name="source_kind" defaultValue={v.source_kind}>{sources.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></div>
          <div><label htmlFor={`${id}r`}>{t("Referensi", "Reference")}</label><input id={`${id}r`} name="source_ref" maxLength={500} defaultValue={v.source_ref} placeholder={t("Dokumen, tautan, atau narasumber", "Document, link, or person")} /></div>
          <div><label htmlFor={`${id}n`}>{t("Alasan", "Reason")}</label><input id={`${id}n`} name="note" maxLength={1000} defaultValue={v.note} /></div>
        </div>
      </details>
      <div className="actions">
        {canPublish && <Submit name="mode" value="resmi" pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan & verifikasi", "Save & verify")}</Submit>}
        <Submit className={canPublish ? "ghost" : undefined} name="mode" value="tunggu" pendingText={t("Menyimpan…", "Saving…")}>{canPublish ? t("Simpan sebagai draf", "Save as draft") : t("Simpan", "Save")}</Submit>
      </div>
    </form>
  );
}

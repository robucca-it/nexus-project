"use client";

import { useEffect, useRef, useState } from "react";
import { requestUpload } from "@/app/files/actions";
import { discardAttachment } from "@/app/projects/[id]/moodboard/actions";
import { Icon, type IconName } from "./Icon";
import { confirmWithRetry, OFFLINE, putFile, UploadError } from "./uploadClient";
import { useT } from "./Lang";
import { m } from "../i18n";

type Att = { key: number; name: string; size: number; preview: string; pct: number; state: "unggah" | "periksa" | "siap" | "gagal"; id?: number; error?: string };

const ACCEPT = "image/jpeg,image/png,image/webp";

/**
 * Lampiran gambar di kotak tulis Moodboard: gambar diunggah ke storage begitu dipilih (supaya kirim
 * terasa cepat), tetapi belum tampil di moodboard. Baru ikut terkirim sebagai acuan bersama prompt
 * (`source_file_id`). Satu lampiran; memilih lagi mengganti yang lama. Lampiran yang dilepas dihapus.
 * `sent` = id permintaan gambar terbaru dari server: berubah setelah kirim berhasil, lampiran dikosongkan.
 * Dipakai juga di Model 3D: `onState` memberi tahu id lampiran yang siap (atau null) dan apakah masih diunggah.
 */
export function BoardAttach({ projectId, maxBytes, sent, icon = "upload", label = m("Lampirkan gambar acuan", "Attach a reference image"), onState }: {
  projectId: number; maxBytes: number; sent: number; icon?: IconName; label?: string; onState?: (id: number | null, busy: boolean) => void;
}) {
  const t = useT();
  const [att, setAtt] = useState<Att | null>(null);
  const xhr = useRef<XMLHttpRequest | null>(null);
  const seq = useRef(0);
  const anchor = useRef<HTMLSpanElement>(null);

  const [seen, setSeen] = useState(sent);
  if (seen !== sent) {
    setSeen(sent);
    setAtt(null);
  }

  // Pratinjau lokal (object URL) dilepas saat lampiran berganti atau komponen hilang.
  useEffect(() => () => { if (att) URL.revokeObjectURL(att.preview); }, [att?.preview]); // eslint-disable-line react-hooks/exhaustive-deps

  // Kirim ditahan selama lampiran masih diunggah, supaya prompt tidak terkirim tanpa gambarnya.
  const busy = att?.state === "unggah" || att?.state === "periksa";
  const readyId = att?.state === "siap" ? att.id ?? null : null;
  useEffect(() => { onState?.(readyId, busy); }, [readyId, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const [warned, setWarn] = useState(false);
  const warn = busy && warned;
  useEffect(() => {
    const form = anchor.current?.closest("form");
    if (!form || !busy) return;
    const hold = (e: SubmitEvent) => { e.preventDefault(); setWarn(true); };
    form.addEventListener("submit", hold);
    return () => form.removeEventListener("submit", hold);
  }, [busy]);

  const patch = (key: number, p: Partial<Att>) => setAtt((a) => (a && a.key === key ? { ...a, ...p } : a));

  function drop(a: Att | null) {
    xhr.current?.abort();
    xhr.current = null;
    if (a?.id) void discardAttachment(projectId, a.id).catch(() => {});
  }

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    drop(att);
    setWarn(false);
    const key = ++seq.current;
    setAtt({ key, name: file.name, size: file.size, preview: URL.createObjectURL(file), pct: 0, state: "unggah" });
    try {
      if (!ACCEPT.split(",").includes(file.type)) throw new UploadError(t("Gunakan gambar JPG, PNG, atau WebP.", "Use a JPG, PNG, or WebP image."));
      if (file.size > maxBytes) throw new UploadError(t(`Ukuran file melebihi batas (maksimal ${t.bytes(maxBytes)}).`, `The file is too large (maximum ${t.bytes(maxBytes)}).`));
      const r = await requestUpload({ projectId, name: file.name, mime: file.type, size: file.size, contentId: null, board: false, drawingId: null, model: false, pano: false });
      if (!r.ok) throw new UploadError(r.error);
      if (seq.current !== key) return;
      patch(key, { id: r.id });
      await putFile(r.put, file, (pct) => patch(key, { pct }), (x) => { xhr.current = x; });
      xhr.current = null;
      patch(key, { state: "periksa", pct: 100 });
      const c = await confirmWithRetry(r.id);
      if (!c.ok) throw new UploadError(c.error);
      patch(key, { state: "siap" });
    } catch (err) {
      if (seq.current === key) patch(key, { state: "gagal", error: err instanceof UploadError ? err.message : OFFLINE });
    }
  }

  function remove() {
    drop(att);
    seq.current++;
    setAtt(null);
  }

  return (
    <span ref={anchor} className="batt">
      <label className="icsel batt-btn" title={t(label)}>
        <Icon name={icon} />
        <input type="file" accept={ACCEPT} onChange={pick} aria-label={t(label)} />
      </label>
      {att?.state === "siap" && att.id && <input type="hidden" name="source_file_id" value={att.id} />}
      {att && (
        <span className={att.state === "gagal" ? "batt-chip err" : "batt-chip"}>
          {/* eslint-disable-next-line @next/next/no-img-element -- pratinjau lokal (object URL) sebelum diunggah */}
          <img src={att.preview} alt="" />
          <span className="batt-t">
            <span className="batt-n" title={att.name}>{att.name}</span>
            <span className={att.state === "gagal" || warn ? "overdue" : "muted num"} role={att.state === "gagal" ? "alert" : undefined}>
              {att.state === "gagal" ? t(att.error ?? "") : att.state === "siap" ? t.bytes(att.size) : warn ? t("Tunggu hingga unggahan selesai", "Wait for the upload to finish") : att.state === "periksa" ? t("Memeriksa…", "Checking…") : `${att.pct}%`}
            </span>
          </span>
          <button type="button" className="ib" onClick={remove} aria-label={t(`Lepas lampiran: ${att.name}`, `Remove attachment: ${att.name}`)} title={t("Lepas", "Remove")}><Icon name="close" /></button>
        </span>
      )}
    </span>
  );
}

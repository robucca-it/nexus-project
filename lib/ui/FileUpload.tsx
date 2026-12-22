"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { requestUpload } from "@/app/files/actions";
import { confirmWithRetry, OFFLINE, putFile, UploadError } from "./uploadClient";
import type { PutTarget } from "@/lib/storage";
import { Icon } from "./Icon";
import { useT } from "./Lang";
import { m } from "../i18n";

type State = "antre" | "unggah" | "periksa" | "selesai" | "gagal";
type Item = { key: number; name: string; size: number; pct: number; state: State; error?: string };

const LABEL: Record<State, string> = { antre: m("Dalam antrean", "Queued"), unggah: m("Mengunggah…", "Uploading…"), periksa: m("Memeriksa…", "Checking…"), selesai: m("Selesai", "Completed"), gagal: m("Gagal", "Failed") };

// Unggah berkas proyek langsung dari browser ke object storage: minta URL bertanda tangan ke
// server, kirim berkas ke URL itu (dengan progres), lalu minta server memeriksa hasilnya.
// Berkas diproses satu per satu supaya progres jelas dan koneksi lambat tidak terbagi.
// `latestId` = id berkas terbaru di daftar dari server; saat berubah, baris "Selesai" dibersihkan.
// `contentId` melampirkan berkas ke satu butir konten; `board` menaruhnya di moodboard proyek; `drawingId` menjadikannya versi baru satu gambar kerja; `model` hanya menerima model 3D (.glb); `pano` menjadikannya panorama tur 360;
// `label` dan `hint` mengganti teks tombol dan keterangannya; `hint=""` menyembunyikan keterangan.
// `icon`: tombol hanya ikon (label jadi tooltip dan nama untuk pembaca layar).
export function FileUpload({ projectId, maxBytes, latestId, contentId, board, drawingId, model, pano, label, hint, accept, icon }: {
  projectId: number; maxBytes: number; latestId: number; contentId?: number; board?: boolean; drawingId?: number; model?: boolean; pano?: boolean; label?: string; hint?: string; accept?: string; icon?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const queue = useRef<{ key: number; file: File }[]>([]);
  const running = useRef(false);
  const active = useRef<{ key: number; xhr: XMLHttpRequest | null } | null>(null);
  const seq = useRef(0);

  const [seen, setSeen] = useState(latestId);
  if (seen !== latestId) {
    setSeen(latestId);
    setItems((xs) => xs.filter((x) => x.state !== "selesai"));
  }

  const busy = items.some((i) => i.state === "antre" || i.state === "unggah" || i.state === "periksa");
  // Menutup tab saat mengunggah membatalkan unggahan: minta konfirmasi browser dulu.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const patch = (key: number, p: Partial<Item>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));

  const put = (key: number, target: PutTarget, file: File) =>
    putFile(target, file, (pct) => patch(key, { pct }), (xhr) => { active.current = { key, xhr }; });

  // Unggahan yang gagal atau dibatalkan tidak perlu dilaporkan ke server: catatannya dibersihkan
  // server sendiri setelah URL unggahnya kedaluwarsa.
  async function uploadOne(key: number, file: File) {
    if (file.size === 0) throw new UploadError(t("File kosong.", "The file is empty."));
    if (file.size > maxBytes) throw new UploadError(t(`Ukuran file melebihi batas (maksimal ${t.bytes(maxBytes)}).`, `The file is too large (maximum ${t.bytes(maxBytes)}).`));
    active.current = { key, xhr: null };
    patch(key, { state: "unggah" });
    const r = await requestUpload({ projectId, name: file.name, mime: file.type, size: file.size, contentId: contentId ?? null, board: board === true, drawingId: drawingId ?? null, model: model === true, pano: pano === true });
    if (!r.ok) throw new UploadError(r.error);
    if (active.current?.key !== key) throw new UploadError(t("Dibatalkan.", "Cancelled."));
    await put(key, r.put, file);
    patch(key, { state: "periksa", pct: 100 });
    const c = await confirmWithRetry(r.id);
    if (!c.ok) throw new UploadError(c.error);
  }

  async function run() {
    if (running.current) return;
    running.current = true;
    for (let job = queue.current.shift(); job; job = queue.current.shift()) {
      try {
        await uploadOne(job.key, job.file);
        patch(job.key, { state: "selesai", pct: 100 });
      } catch (e) {
        patch(job.key, { state: "gagal", error: e instanceof UploadError ? e.message : OFFLINE });
      }
      active.current = null;
    }
    running.current = false;
    // Selalu muat ulang daftar: konfirmasi bisa saja berhasil di server walau jawabannya tidak sampai.
    router.refresh();
  }

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    const jobs = files.map((file) => ({ key: ++seq.current, file }));
    queue.current.push(...jobs);
    setItems((xs) => [...xs.filter((x) => x.state !== "selesai" && x.state !== "gagal"), ...jobs.map((j) => ({ key: j.key, name: j.file.name, size: j.file.size, pct: 0, state: "antre" as const }))]);
    void run();
  }

  function cancel(i: Item) {
    if (i.state === "antre") {
      queue.current = queue.current.filter((j) => j.key !== i.key);
      setItems((xs) => xs.filter((x) => x.key !== i.key));
    } else if (active.current?.key === i.key) {
      // Sedang mengirim: hentikan. Sebelum pengiriman mulai: tandai agar langkah berikutnya berhenti.
      if (active.current.xhr) active.current.xhr.abort();
      else active.current = null;
    }
  }

  return (
    <div className="upl">
      <div className="row">
        <label className={icon ? "btn ic" : "btn"} title={icon ? label ?? t("Unggah file", "Upload file") : undefined}>
          <input type="file" multiple accept={accept} onChange={pick} aria-label={icon ? label ?? t("Unggah file", "Upload file") : undefined} />
          <Icon name="upload" />{!icon && (label ?? t("Unggah file", "Upload file"))}
        </label>
        {hint !== "" && <span className="muted">{hint ?? t(`Maksimal ${t.bytes(maxBytes)} per file.`, `Up to ${t.bytes(maxBytes)} per file.`)}</span>}
      </div>
      {items.length > 0 && (
        <ul className="upl-list" aria-live="polite">
          {items.map((i) => (
            <li key={i.key} className={i.state === "gagal" ? "err" : undefined}>
              <span className="upl-n" title={i.name}>{i.name}</span>
              <span className="muted num">{t.bytes(i.size)}</span>
              {i.state === "gagal" ? <span className="upl-s overdue" role="alert">{t(i.error ?? "")}</span>
                : i.state === "selesai" ? <span className="upl-s"><span className="tag dot t-green">{t("Selesai", "Completed")}</span></span>
                : <span className="upl-s"><progress max={100} value={i.pct} aria-label={`${t(LABEL[i.state])}: ${i.name}`} /><span className="muted num">{i.state === "unggah" ? `${i.pct}%` : t(LABEL[i.state])}</span></span>}
              {i.state === "gagal" || i.state === "selesai"
                ? <button type="button" className="ib" aria-label={t(`Tutup: ${i.name}`, `Dismiss: ${i.name}`)} title={t("Tutup", "Dismiss")} onClick={() => setItems((xs) => xs.filter((x) => x.key !== i.key))}><Icon name="close" /></button>
                : <button type="button" className="ib" aria-label={t(`Batalkan unggahan: ${i.name}`, `Cancel upload: ${i.name}`)} title={t("Batalkan", "Cancel")} disabled={i.state === "periksa"} onClick={() => cancel(i)}><Icon name="close" /></button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

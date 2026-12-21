"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { confirmUpload, requestUpload } from "@/app/files/actions";
import type { PutTarget } from "@/lib/storage";
import { fmtBytes } from "@/lib/util";
import { Icon } from "./Icon";

type State = "antre" | "unggah" | "periksa" | "selesai" | "gagal";
type Item = { key: number; name: string; size: number; pct: number; state: State; error?: string };

const LABEL: Record<State, string> = { antre: "Antre", unggah: "Lagi upload…", periksa: "Lagi dicek…", selesai: "Selesai", gagal: "Gagal" };

/** Kegagalan yang pesannya layak ditampilkan apa adanya; galat lain dianggap gangguan koneksi ke server. */
class UploadError extends Error {}
const OFFLINE = "Nggak bisa nyambung ke server. Cek koneksi lalu coba lagi.";
const CONFIRM_TRIES = 3;

// Konfirmasi aman diulang. Dicoba lagi bila koneksi ke server putus atau storage sedang tidak bisa
// dihubungi, supaya berkas besar yang sudah terkirim tidak perlu diunggah ulang.
async function confirm(id: number) {
  for (let attempt = 1; ; attempt++) {
    try {
      const c = await confirmUpload(id);
      if (c.ok || !c.retry || attempt === CONFIRM_TRIES) return c;
    } catch (e) {
      if (attempt === CONFIRM_TRIES) throw e;
    }
    await new Promise((r) => setTimeout(r, attempt * 2000));
  }
}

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

  function put(key: number, target: PutTarget, file: File): Promise<void> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      active.current = { key, xhr };
      xhr.open("PUT", target.url);
      // Header ini ikut ditandatangani server: harus dikirim persis sama.
      for (const [k, v] of Object.entries(target.headers)) xhr.setRequestHeader(k, v);
      let last = -1;
      xhr.upload.onprogress = (e) => {
        const pct = e.lengthComputable ? Math.floor((e.loaded / e.total) * 100) : 0;
        if (pct === last) return;
        last = pct;
        patch(key, { pct });
      };
      xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new UploadError(`Upload ditolak storage (kode ${xhr.status}).`)));
      // Status 0: koneksi putus, atau browser memblokir karena CORS bucket belum mengizinkan situs ini.
      xhr.onerror = () => reject(new UploadError("Upload gagal. Cek koneksi lalu coba lagi. Kalau masih gagal, minta admin cek CORS storage."));
      xhr.onabort = () => reject(new UploadError("Dibatalkan."));
      xhr.send(file);
    });
  }

  // Unggahan yang gagal atau dibatalkan tidak perlu dilaporkan ke server: catatannya dibersihkan
  // server sendiri setelah URL unggahnya kedaluwarsa.
  async function uploadOne(key: number, file: File) {
    if (file.size === 0) throw new UploadError("File-nya kosong.");
    if (file.size > maxBytes) throw new UploadError(`File kebesaran (maks ${fmtBytes(maxBytes)}).`);
    active.current = { key, xhr: null };
    patch(key, { state: "unggah" });
    const r = await requestUpload({ projectId, name: file.name, mime: file.type, size: file.size, contentId: contentId ?? null, board: board === true, drawingId: drawingId ?? null, model: model === true, pano: pano === true });
    if (!r.ok) throw new UploadError(r.error);
    if (active.current?.key !== key) throw new UploadError("Dibatalkan.");
    await put(key, r.put, file);
    patch(key, { state: "periksa", pct: 100 });
    const c = await confirm(r.id);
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
        <label className={icon ? "btn ic" : "btn"} title={icon ? label ?? "Upload file" : undefined}>
          <input type="file" multiple accept={accept} onChange={pick} aria-label={icon ? label ?? "Upload file" : undefined} />
          <Icon name="upload" />{!icon && (label ?? "Upload file")}
        </label>
        {hint !== "" && <span className="muted">{hint ?? `Maks ${fmtBytes(maxBytes)} per file.`}</span>}
      </div>
      {items.length > 0 && (
        <ul className="upl-list" aria-live="polite">
          {items.map((i) => (
            <li key={i.key} className={i.state === "gagal" ? "err" : undefined}>
              <span className="upl-n" title={i.name}>{i.name}</span>
              <span className="muted num">{fmtBytes(i.size)}</span>
              {i.state === "gagal" ? <span className="upl-s overdue" role="alert">{i.error}</span>
                : i.state === "selesai" ? <span className="upl-s"><span className="tag dot t-green">Selesai</span></span>
                : <span className="upl-s"><progress max={100} value={i.pct} aria-label={`${LABEL[i.state]}: ${i.name}`} /><span className="muted num">{i.state === "unggah" ? `${i.pct}%` : LABEL[i.state]}</span></span>}
              {i.state === "gagal" || i.state === "selesai"
                ? <button type="button" className="ib" aria-label={`Tutup: ${i.name}`} title="Tutup" onClick={() => setItems((xs) => xs.filter((x) => x.key !== i.key))}><Icon name="close" /></button>
                : <button type="button" className="ib" aria-label={`Batalin upload: ${i.name}`} title="Batalin" disabled={i.state === "periksa"} onClick={() => cancel(i)}><Icon name="close" /></button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

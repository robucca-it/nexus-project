"use client";

import { confirmUpload } from "@/app/files/actions";
import type { PutTarget } from "@/lib/storage";

// Langkah unggah berkas dari browser yang dipakai bersama FileUpload dan lampiran Moodboard.

/** Kegagalan yang pesannya layak ditampilkan apa adanya; galat lain dianggap gangguan koneksi ke server. */
export class UploadError extends Error {}
export const OFFLINE = "Nggak bisa nyambung ke server. Cek koneksi lalu coba lagi.";
const CONFIRM_TRIES = 3;

// Konfirmasi aman diulang. Dicoba lagi bila koneksi ke server putus atau storage sedang tidak bisa
// dihubungi, supaya berkas besar yang sudah terkirim tidak perlu diunggah ulang.
export async function confirmWithRetry(id: number) {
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

/** Kirim berkas ke URL bertanda tangan. `onXhr` menerima XHR-nya supaya pemanggil bisa membatalkan. */
export function putFile(target: PutTarget, file: File, onProgress: (pct: number) => void, onXhr: (xhr: XMLHttpRequest) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    onXhr(xhr);
    xhr.open("PUT", target.url);
    // Header ini ikut ditandatangani server: harus dikirim persis sama.
    for (const [k, v] of Object.entries(target.headers)) xhr.setRequestHeader(k, v);
    let last = -1;
    xhr.upload.onprogress = (e) => {
      const pct = e.lengthComputable ? Math.floor((e.loaded / e.total) * 100) : 0;
      if (pct === last) return;
      last = pct;
      onProgress(pct);
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new UploadError(`Upload ditolak storage (kode ${xhr.status}).`)));
    // Status 0: koneksi putus, atau browser memblokir karena CORS bucket belum mengizinkan situs ini.
    xhr.onerror = () => reject(new UploadError("Upload gagal. Cek koneksi lalu coba lagi. Kalau masih gagal, minta admin cek CORS storage."));
    xhr.onabort = () => reject(new UploadError("Dibatalkan."));
    xhr.send(file);
  });
}

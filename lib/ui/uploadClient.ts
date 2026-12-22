"use client";

import { confirmUpload } from "@/app/files/actions";
import type { PutTarget } from "@/lib/storage";
import { m } from "../i18n.ts";

// Langkah unggah berkas dari browser yang dipakai bersama FileUpload dan lampiran Moodboard.

/** Kegagalan yang pesannya layak ditampilkan apa adanya; galat lain dianggap gangguan koneksi ke server. */
export class UploadError extends Error {}
export const OFFLINE = m("Tidak dapat terhubung ke server. Periksa koneksi, lalu coba lagi.", "Could not connect to the server. Check your connection and try again.");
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
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new UploadError(m(`Unggahan ditolak oleh penyimpanan (kode ${xhr.status}).`, `Storage rejected the upload (code ${xhr.status}).`))));
    // Status 0: koneksi putus, atau browser memblokir karena CORS bucket belum mengizinkan situs ini.
    xhr.onerror = () => reject(new UploadError(m("Unggahan gagal. Periksa koneksi, lalu coba lagi. Jika masih gagal, minta admin memeriksa konfigurasi CORS penyimpanan.", "The upload failed. Check your connection and try again. If it still fails, ask an admin to check the storage CORS configuration.")));
    xhr.onabort = () => reject(new UploadError(m("Dibatalkan.", "Cancelled.")));
    xhr.send(file);
  });
}

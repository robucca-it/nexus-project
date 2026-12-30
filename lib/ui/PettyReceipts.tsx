"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { confirmReceipt, createPettyEntry, requestReceipt } from "@/app/petty-cash/actions";
import { OFFLINE, putFile, UploadError } from "./uploadClient";
import { Icon } from "./Icon";
import { Submit } from "./Submit";
import { useT } from "./Lang";
import { m, type T, plural } from "../i18n";
import { Toast } from "./Toast";

// Bukti petty cash (foto nota/struk, PDF): diunggah langsung dari browser ke object storage, sama seperti
// berkas proyek (lib/ui/FileUpload.tsx), satu per satu. Unggahan yang gagal tidak perlu dilaporkan:
// barisnya dibersihkan server setelah URL unggahnya kedaluwarsa.

const CONFIRM_TRIES = 3;

async function uploadOne(entryId: number, file: File, maxBytes: number, t: T, onPct: (pct: number) => void) {
  if (file.size === 0) throw new UploadError(m("File kosong.", "The file is empty."));
  if (file.size > maxBytes) throw new UploadError(m(`Ukuran file melebihi batas (maksimal ${t.bytes(maxBytes)}).`, `The file is too large (maximum ${t.bytes(maxBytes)}).`));
  const r = await requestReceipt({ entryId, name: file.name, mime: file.type, size: file.size });
  if (!r.ok) throw new UploadError(r.error);
  await putFile(r.put, file, onPct, () => {});
  for (let attempt = 1; ; attempt++) {
    try {
      const c = await confirmReceipt(r.id);
      if (c.ok) return;
      if (!c.retry || attempt === CONFIRM_TRIES) throw new UploadError(c.error);
    } catch (e) {
      if (e instanceof UploadError || attempt === CONFIRM_TRIES) throw e;
    }
    await new Promise((res) => setTimeout(res, attempt * 2000));
  }
}

/** Unggah semua berkas berurutan. Mengembalikan pesan gagal per berkas (kosong = semua berhasil). */
async function uploadAll(entryId: number, files: File[], maxBytes: number, t: T, onStatus: (s: string) => void): Promise<string[]> {
  const errors: string[] = [];
  for (const [n, f] of files.entries()) {
    const tag = files.length > 1 ? m(`Bukti ${n + 1}/${files.length}`, `Receipt ${n + 1}/${files.length}`) : m("Bukti", "Receipt");
    try {
      await uploadOne(entryId, f, maxBytes, t, (pct) => onStatus(`${tag}: ${pct}%`));
    } catch (e) {
      errors.push(`${f.name}: ${e instanceof UploadError ? e.message : OFFLINE}`);
    }
  }
  return errors;
}

const filesOf = (fd: FormData) => fd.getAll("bukti").filter((v): v is File => v instanceof File && v.size > 0);

/** Form catat baru: catatan disimpan dulu, lalu buktinya diunggah ke catatan itu. */
export function PettyCreateForm({ children, accept, maxBytes, maxFiles, storage }: {
  children: React.ReactNode; accept: string; maxBytes: number; maxFiles: number; storage: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  // React mengosongkan form setiap kali action selesai, juga saat ditolak: isian ditahan sampai benar-benar
  // tersimpan. (Reset dari form di dialog Kelola kategori juga naik ke sini lewat portal, jadi cek target.)
  const saved = useRef(false);

  async function submit(fd: FormData) {
    saved.current = false;
    setError(null);
    const files = filesOf(fd);
    fd.delete("bukti"); // isi berkas tidak dikirim lewat server, langsung ke storage
    if (files.length > maxFiles) return setError(t(`Maksimal ${maxFiles} bukti per catatan.`, `Up to ${maxFiles} receipts per transaction.`));
    const big = files.find((f) => f.size > maxBytes);
    if (big) return setError(t(`Ukuran ${big.name} melebihi batas (maksimal ${t.bytes(maxBytes)}).`, `${big.name} is too large (maximum ${t.bytes(maxBytes)}).`));
    let r: Awaited<ReturnType<typeof createPettyEntry>>;
    try {
      r = await createPettyEntry(fd);
    } catch {
      return setError(OFFLINE);
    }
    if (!r.ok) return setError(r.error);
    saved.current = true;
    if (files.length === 0) return router.push(r.url);
    setStatus(t("Mengunggah bukti…", "Uploading receipts…"));
    const errors = await uploadAll(r.id, files, maxBytes, t, setStatus);
    // Catatannya sudah tersimpan: bila ada bukti yang gagal, buka halaman catatan supaya bisa diulang.
    if (errors.length) router.push(`/petty-cash/${r.id}?err=${encodeURIComponent(t(`Transaksi tersimpan, tetapi bukti gagal diunggah. ${errors.join(" ")}`, `The transaction was saved, but the receipts could not be uploaded. ${errors.join(" ")}`))}`);
    else router.push(r.url);
  }

  return (
    <form className="disc-b" action={submit} onReset={(e) => { if (e.target === e.currentTarget && !saved.current) e.preventDefault(); }}>
      {error && <Toast onClose={() => setError(null)}>{t(error)}</Toast>}
      {children}
      {storage && (
        <>
          <label htmlFor="pbukti">{t("Bukti (foto nota/struk atau PDF)", "Receipts (photo or PDF)")}</label>
          <input id="pbukti" type="file" name="bukti" accept={accept} multiple />
        </>
      )}
      <div className="actions">
        <Submit pendingText={status ? t(status) : t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit>
      </div>
    </form>
  );
}

/** Tambah bukti ke catatan yang sudah ada (halaman edit). */
export function ReceiptUpload({ entryId, accept, maxBytes, left }: { entryId: number; accept: string; maxBytes: number; left: number }) {
  const t = useT();
  const router = useRouter();
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    setError(null);
    if (files.length > left) return setError(t(`Sisa kuota ${left} bukti untuk transaksi ini.`, `${left} ${plural(left, "more receipt")} allowed for this transaction.`));
    setStatus(t("Mengunggah…", "Uploading…"));
    const errors = await uploadAll(entryId, files, maxBytes, t, setStatus);
    setStatus(null);
    if (errors.length) setError(errors.join(" "));
    router.refresh();
  }

  return (
    <div className="upl">
      <div className="row">
        <label className="btn" aria-disabled={!!status || left <= 0 || undefined}>
          <input type="file" multiple accept={accept} onChange={pick} disabled={!!status || left <= 0} />
          <Icon name="upload" />{t("Unggah bukti", "Upload receipts")}
        </label>
        <span className="muted" aria-live="polite">{status ? t(status) : t(`Foto atau PDF, maksimal ${t.bytes(maxBytes)}.`, `Photo or PDF, up to ${t.bytes(maxBytes)}.`)}</span>
      </div>
      {error && <Toast onClose={() => setError(null)}>{t(error)}</Toast>}
    </div>
  );
}

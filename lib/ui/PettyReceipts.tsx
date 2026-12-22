"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { confirmReceipt, createPettyEntry, requestReceipt } from "@/app/petty-cash/actions";
import { OFFLINE, putFile, UploadError } from "./uploadClient";
import { fmtBytes } from "@/lib/util";
import { Icon } from "./Icon";
import { Submit } from "./Submit";

// Bukti petty cash (foto nota/struk, PDF): diunggah langsung dari browser ke object storage, sama seperti
// berkas proyek (lib/ui/FileUpload.tsx), satu per satu. Unggahan yang gagal tidak perlu dilaporkan:
// barisnya dibersihkan server setelah URL unggahnya kedaluwarsa.

const CONFIRM_TRIES = 3;

async function uploadOne(entryId: number, file: File, maxBytes: number, onPct: (pct: number) => void) {
  if (file.size === 0) throw new UploadError("File-nya kosong.");
  if (file.size > maxBytes) throw new UploadError(`File kebesaran (maks ${fmtBytes(maxBytes)}).`);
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
async function uploadAll(entryId: number, files: File[], maxBytes: number, onStatus: (s: string) => void): Promise<string[]> {
  const errors: string[] = [];
  for (const [n, f] of files.entries()) {
    const tag = files.length > 1 ? `Bukti ${n + 1}/${files.length}` : "Bukti";
    try {
      await uploadOne(entryId, f, maxBytes, (pct) => onStatus(`${tag}: ${pct}%`));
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
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  async function submit(fd: FormData) {
    setError(null);
    const files = filesOf(fd);
    fd.delete("bukti"); // isi berkas tidak dikirim lewat server, langsung ke storage
    if (files.length > maxFiles) return setError(`Maksimal ${maxFiles} bukti per catatan.`);
    const big = files.find((f) => f.size > maxBytes);
    if (big) return setError(`${big.name} kebesaran (maks ${fmtBytes(maxBytes)}).`);
    let r: Awaited<ReturnType<typeof createPettyEntry>>;
    try {
      r = await createPettyEntry(fd);
    } catch {
      return setError(OFFLINE);
    }
    if (!r.ok) return setError(r.error);
    if (files.length === 0) return router.push(r.url);
    setStatus("Lagi upload bukti…");
    const errors = await uploadAll(r.id, files, maxBytes, setStatus);
    // Catatannya sudah tersimpan: bila ada bukti yang gagal, buka halaman catatan supaya bisa diulang.
    if (errors.length) router.push(`/petty-cash/${r.id}?err=${encodeURIComponent(`Catatan tersimpan, tapi bukti gagal. ${errors.join(" ")}`)}`);
    else router.push(r.url);
  }

  return (
    <form className="disc-b" action={submit}>
      {error && <div className="alert err" role="alert">{error}</div>}
      {children}
      {storage && (
        <>
          <label htmlFor="pbukti">Bukti (foto nota/struk atau PDF)</label>
          <input id="pbukti" type="file" name="bukti" accept={accept} multiple />
        </>
      )}
      <div className="actions">
        <Submit pendingText={status ?? "Menyimpan…"}>Simpan</Submit>
      </div>
    </form>
  );
}

/** Tambah bukti ke catatan yang sudah ada (halaman edit). */
export function ReceiptUpload({ entryId, accept, maxBytes, left }: { entryId: number; accept: string; maxBytes: number; left: number }) {
  const router = useRouter();
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    setError(null);
    if (files.length > left) return setError(`Sisa ${left} bukti lagi untuk catatan ini.`);
    setStatus("Lagi upload…");
    const errors = await uploadAll(entryId, files, maxBytes, setStatus);
    setStatus(null);
    if (errors.length) setError(errors.join(" "));
    router.refresh();
  }

  return (
    <div className="upl">
      <div className="row">
        <label className="btn" aria-disabled={!!status || left <= 0 || undefined}>
          <input type="file" multiple accept={accept} onChange={pick} disabled={!!status || left <= 0} />
          <Icon name="upload" />Upload bukti
        </label>
        <span className="muted" aria-live="polite">{status ?? `Foto atau PDF, maks ${fmtBytes(maxBytes)}.`}</span>
      </div>
      {error && <div className="alert err" role="alert" style={{ marginTop: 12 }}>{error}</div>}
    </div>
  );
}

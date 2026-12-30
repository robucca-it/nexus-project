import { fmtBytes } from "../util.ts";
import { m } from "../i18n.ts";

export type FileLimits = { accept: string; maxFiles: number; maxFileBytes: number; maxTotalBytes: number };

/**
 * Tambahkan isi folder: jenis yang tidak didukung dilewati, PDF didahulukan, sampai batasnya penuh.
 * problem = berapa yang tidak ikut. File tersembunyi (mis. .DS_Store) tidak dihitung.
 */
export function addFolder(current: File[], picked: File[], limits: FileLimits): { files: File[]; problem: string | null } {
  const types = limits.accept.split(",");
  const seen = picked.filter((f) => !f.name.startsWith("."));
  const usable = seen.filter((f) => types.includes(f.type)).sort((a, b) => Number(b.type === "application/pdf") - Number(a.type === "application/pdf"));
  if (!usable.length) return { files: current, problem: m("Folder ini tidak berisi PDF atau gambar.", "This folder contains no PDFs or images.") };
  const { files } = addFiles(current, usable, limits);
  return { files, problem: leftOut(seen.length - (files.length - current.length), limits) };
}

export function leftOut(n: number, limits: FileLimits): string | null {
  return n > 0 ? m(`${n} file tidak ditambahkan. Hanya PDF dan gambar, maksimal ${limits.maxFiles} file, total ${fmtBytes(limits.maxTotalBytes)}.`, `${n} files not added. PDFs and images only, up to ${limits.maxFiles} files, ${fmtBytes(limits.maxTotalBytes)} in total.`) : null;
}

/** Tambahkan file pilihan ke daftar selama masih dalam batas. problem = alasan file terakhir yang ditolak. */
export function addFiles(current: File[], picked: File[], limits: FileLimits): { files: File[]; problem: string | null } {
  const types = limits.accept.split(",");
  const files = [...current];
  let problem: string | null = null;
  for (const f of picked) {
    if (!types.includes(f.type)) problem = m(`"${f.name}" bukan file PDF, JPG, PNG, atau WebP.`, `"${f.name}" is not a PDF, JPG, PNG, or WebP file.`);
    else if (f.size > limits.maxFileBytes) problem = m(`"${f.name}" terlalu besar (maksimal ${fmtBytes(limits.maxFileBytes)} per file).`, `"${f.name}" is too large (maximum ${fmtBytes(limits.maxFileBytes)} per file).`);
    else if (files.length >= limits.maxFiles) problem = m(`Maksimal ${limits.maxFiles} file per pengiriman.`, `Maximum ${limits.maxFiles} files per submission.`);
    else if (files.reduce((n, x) => n + x.size, 0) + f.size > limits.maxTotalBytes) problem = m(`Total ukuran file melebihi batas (maksimal ${fmtBytes(limits.maxTotalBytes)}).`, `Total file size exceeds the limit (maximum ${fmtBytes(limits.maxTotalBytes)}).`);
    else files.push(f);
  }
  return { files, problem };
}

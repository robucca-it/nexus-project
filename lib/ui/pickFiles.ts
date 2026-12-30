import { fmtBytes } from "../util.ts";
import { m } from "../i18n.ts";
import { accepts } from "./dropRules.ts";

export type FileLimits = { accept: string; maxFiles: number; maxFileBytes: number; maxTotalBytes: number; /** Jenis yang diterima, untuk pesan; tanpa ini PDF dan foto. */ kinds?: string };

const some = (xs: string[]) => xs.slice(0, 3).join(", ") + (xs.length > 3 ? m(` dan ${xs.length - 3} lainnya`, ` and ${xs.length - 3} more`) : "");

/** Alasan sebagian isi folder tidak ikut: jenisnya tidak didukung, atau batasnya sudah penuh. null = semua ikut. */
export function leftOut(unsupported: string[], over: number, limits: FileLimits): string | null {
  const why = [
    unsupported.length ? m(`Jenis file tidak didukung: ${some(unsupported)}.`, `File type not supported: ${some(unsupported)}.`) : "",
    over > 0 ? m(`${over} file tidak ditambahkan: maksimal ${limits.maxFiles} file, total ${fmtBytes(limits.maxTotalBytes)}.`, `${over} files not added: up to ${limits.maxFiles} files, ${fmtBytes(limits.maxTotalBytes)} in total.`) : "",
  ].filter(Boolean);
  return why.length ? why.join(" ") : null;
}

/** Tambahkan isi folder: PDF didahulukan, sampai batasnya penuh. File tersembunyi (mis. .DS_Store) diabaikan. */
export function addFolder(current: File[], picked: File[], limits: FileLimits): { files: File[]; problem: string | null } {
  const seen = picked.filter((f) => !f.name.startsWith("."));
  if (!seen.length) return { files: current, problem: m("Folder ini kosong.", "This folder is empty.") };
  const usable = seen.filter((f) => accepts(limits.accept, f)).sort((a, b) => Number(b.type === "application/pdf") - Number(a.type === "application/pdf"));
  const { files } = addFiles(current, usable, limits);
  return { files, problem: leftOut(seen.filter((f) => !usable.includes(f)).map((f) => f.name), usable.length - (files.length - current.length), limits) };
}

/** Tambahkan file pilihan ke daftar selama masih dalam batas. problem = alasan file terakhir yang ditolak. */
export function addFiles(current: File[], picked: File[], limits: FileLimits): { files: File[]; problem: string | null } {
  const kinds = limits.kinds ?? m("PDF, JPG, PNG, atau WebP", "PDF, JPG, PNG, or WebP");
  const files = [...current];
  let problem: string | null = null;
  for (const f of picked) {
    if (!accepts(limits.accept, f)) problem = m(`"${f.name}" bukan file ${kinds}.`, `"${f.name}" is not a ${kinds} file.`);
    else if (f.size > limits.maxFileBytes) problem = m(`"${f.name}" terlalu besar (maksimal ${fmtBytes(limits.maxFileBytes)} per file).`, `"${f.name}" is too large (maximum ${fmtBytes(limits.maxFileBytes)} per file).`);
    else if (files.length >= limits.maxFiles) problem = m(`Maksimal ${limits.maxFiles} file per pengiriman.`, `Maximum ${limits.maxFiles} files per submission.`);
    else if (files.reduce((n, x) => n + x.size, 0) + f.size > limits.maxTotalBytes) problem = m(`Total ukuran file melebihi batas (maksimal ${fmtBytes(limits.maxTotalBytes)}).`, `Total file size exceeds the limit (maximum ${fmtBytes(limits.maxTotalBytes)}).`);
    else files.push(f);
  }
  return { files, problem };
}

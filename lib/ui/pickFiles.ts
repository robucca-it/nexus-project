import { fmtBytes } from "../util.ts";

export type FileLimits = { accept: string; maxFiles: number; maxFileBytes: number; maxTotalBytes: number };

/** Tambahkan file pilihan ke daftar selama masih dalam batas. problem = alasan file terakhir yang ditolak. */
export function addFiles(current: File[], picked: File[], limits: FileLimits): { files: File[]; problem: string | null } {
  const types = limits.accept.split(",");
  const files = [...current];
  let problem: string | null = null;
  for (const f of picked) {
    if (!types.includes(f.type)) problem = `"${f.name}" bukan PDF, JPG, PNG, atau WebP.`;
    else if (f.size > limits.maxFileBytes) problem = `"${f.name}" terlalu besar (maks ${fmtBytes(limits.maxFileBytes)} per file).`;
    else if (files.length >= limits.maxFiles) problem = `Maks ${limits.maxFiles} file sekali kirim.`;
    else if (files.reduce((n, x) => n + x.size, 0) + f.size > limits.maxTotalBytes) problem = `Total file kebesaran (maks ${fmtBytes(limits.maxTotalBytes)}).`;
    else files.push(f);
  }
  return { files, problem };
}

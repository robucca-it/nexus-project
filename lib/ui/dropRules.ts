// Aturan drag and drop file (dipakai DropFiles). Browser tidak menerapkan `accept` untuk file yang dilepas, jadi diperiksa di sini.

type FileLike = { name: string; type: string };
type Target = { accept: string; multiple: boolean };

// Jenis yang sering dikosongkan browser atau sistem operasi.
const BY_EXT: Record<string, string> = { heic: "image/heic", heif: "image/heif" };

/** Apakah file cocok dengan atribut `accept` sebuah <input type="file">. `accept` kosong = semua file. */
export function accepts(accept: string, f: FileLike): boolean {
  const rules = accept.split(",").map((r) => r.trim().toLowerCase()).filter(Boolean);
  if (rules.length === 0) return true;
  const name = f.name.toLowerCase();
  const type = f.type.toLowerCase() || BY_EXT[name.split(".").pop() ?? ""] || "";
  return rules.some((r) => (r.startsWith(".") ? name.endsWith(r) : r.endsWith("/*") ? type.startsWith(r.slice(0, -1)) : type === r));
}

/**
 * Pilih input untuk file yang dilepas: input pertama yang menerima salah satunya (mis. di Model 3D file .glb dan
 * gambar punya input berbeda). `skipped` = file yang tidak ikut: jenisnya tidak cocok, atau lebih dari satu untuk input tunggal.
 */
export function routeDrop<I extends Target, F extends FileLike>(inputs: readonly I[], files: readonly F[]): { input: I; files: F[]; skipped: F[] } | null {
  for (const input of inputs) {
    const ok = files.filter((f) => accepts(input.accept, f));
    if (ok.length === 0) continue;
    const used = input.multiple ? ok : ok.slice(0, 1);
    return { input, files: used, skipped: files.filter((f) => !used.includes(f)) };
  }
  return null;
}

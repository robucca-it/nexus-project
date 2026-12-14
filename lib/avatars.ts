// Foto profil: set ikon folder dari file Sketch yang diberikan Hans (2026-12-14), dikonversi ke SVG
// di public/avatars/<warna>-<nn>.svg. Lisensi set ikon belum dikonfirmasi.
// Hanya id dari daftar ini yang boleh disimpan (divalidasi di server).
export const AVATAR_COLORS = { pink: "Pink", hijau: "Hijau", kuning: "Kuning", ungu: "Ungu" } as const;
export type AvatarColor = keyof typeof AVATAR_COLORS;

// Urutan sama dengan file Sketch (5 x 5 per warna).
export const AVATAR_GLYPHS = [
  "kosong", "tambah", "kurang", "silang", "unggah",
  "unduh", "centang", "kiri", "kanan", "bintang",
  "mata", "gembok", "pensil", "teks", "huruf T",
  "grafik", "batang", "kode", "musik", "gambar",
  "putar", "orang", "daftar", "suara", "lokasi",
] as const;

const PERSON = 22; // ikon "orang": dipakai sebagai bawaan

export const AVATARS: string[] = (Object.keys(AVATAR_COLORS) as AvatarColor[]).flatMap((c) =>
  AVATAR_GLYPHS.map((_, i) => `${c}-${String(i + 1).padStart(2, "0")}`),
);
const SET = new Set(AVATARS);

export function isAvatar(v: unknown): v is string {
  return typeof v === "string" && SET.has(v);
}

/** Label untuk pembaca layar, mis. "ungu-22" -> "Ungu, orang". */
export function avatarLabel(id: string): string {
  const [c, n] = id.split("-");
  return `${AVATAR_COLORS[c as AvatarColor] ?? c}, ${AVATAR_GLYPHS[Number(n) - 1] ?? n}`;
}

/** Bawaan untuk akun yang belum memilih: ikon "orang", warnanya stabil per nama. */
export function defaultAvatar(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  const colors = Object.keys(AVATAR_COLORS);
  return `${colors[h % colors.length]}-${PERSON}`;
}

/** Id yang ditampilkan: pilihan user jika valid, selain itu bawaan. */
export function avatarOf(name: string, chosen: string | null | undefined): string {
  return isAvatar(chosen) ? chosen : defaultAvatar(name);
}

export const avatarSrc = (id: string) => `/avatars/${id}.svg`;

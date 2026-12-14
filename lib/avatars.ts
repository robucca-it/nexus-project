// Karakter foto profil. Memakai emoji Unicode: di iPhone/Mac tampil sebagai karakter khas Apple,
// di perangkat lain memakai gaya emoji bawaan perangkat itu. Tidak ada gambar Apple yang dibundel.
// Hanya nilai dari daftar ini yang boleh disimpan (divalidasi di server).
export const AVATARS = [
  "🧑‍💻", "👩‍💻", "👨‍💻", "🧑‍🎨", "👩‍🎨", "👨‍🎨", "🧑‍💼", "👩‍💼", "👨‍💼", "👷", "👷‍♀️", "🧕",
  "🧑", "👩", "👨", "👱‍♀️", "👱", "👩‍🦱", "👨‍🦱", "👩‍🦰", "🧔", "👩‍🦳", "😎", "🤓",
  "🥸", "🤠", "🐱", "🐶", "🦊", "🐼", "🐨", "🦁",
] as const;

export function isAvatar(v: unknown): v is (typeof AVATARS)[number] {
  return typeof v === "string" && (AVATARS as readonly string[]).includes(v);
}

// Bawaan sengaja netral gender: nama tidak memberi tahu siapa seseorang.
const DEFAULTS = ["🧑‍💻", "🧑‍🎨", "🧑‍💼", "🧑", "👷", "😎", "🤓", "🤠"] as const;

/** Karakter bawaan (stabil per nama) untuk akun yang belum memilih. */
export function defaultAvatar(name: string): string {
  let h = 0;
  for (const c of name) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  return DEFAULTS[h % DEFAULTS.length];
}

/** Karakter yang ditampilkan: pilihan user jika valid, selain itu karakter bawaan. */
export function avatarOf(name: string, chosen: string | null | undefined): string {
  return isAvatar(chosen) ? chosen : defaultAvatar(name);
}

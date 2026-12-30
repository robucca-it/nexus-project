// Brand sebagai acuan pembuatan gambar, video, dan model 3D. Model pembuatnya hanya menerima satu prompt dan
// tidak mengenal brand, jadi pengetahuan resmi brand (lib/brands.ts brandContext) masuk lewat dua jalur:
// - Pembuatan media dan Model 3D: Claude menulis arahan brand (lib/ai.ts `brandDirection`) yang ditempel di bawah
//   teks pengguna. Teks aslinya tidak ditulis ulang, jadi yang diminta pengguna tetap didahulukan.
// - Sora menulis promptnya sendiri: `brandGate` menahan permintaan media sampai Sora membaca brand proyeknya.
// Brand tanpa kartu resmi tidak dipakai. Tidak bergantung pada Next.js supaya bisa diuji langsung.
import { canAccess } from "./access.ts";
import { brandContext, type Actor, type BrandContext } from "./brands.ts";
import type { Agency } from "./config.ts";
import type { DB } from "./db.ts";
import { m } from "./i18n.ts";

type Proj = { agency: Agency; brand_id: number | null };
const projectOf = (conn: DB, u: Actor, projectId: number): Proj | null => {
  const p = conn.prepare("SELECT agency, brand_id FROM projects WHERE id=?").get(projectId) as Proj | undefined;
  return p && canAccess(u, p.agency) ? p : null;
};

/**
 * Pengetahuan brand untuk media di satu proyek, atau null (tanpa brand, diarsipkan, atau belum ada kartu resmi).
 * `picked` hanya dipakai bila proyeknya tidak punya brand (mis. ruang Umum), dan harus dari divisi yang sama.
 */
export function mediaBrand(conn: DB, u: Actor, projectId: number, picked: number | null = null): BrandContext | null {
  const p = projectOf(conn, u, projectId);
  const id = p?.brand_id ?? picked;
  if (!p || !id) return null;
  if (conn.prepare("SELECT agency FROM brands WHERE id=?").pluck().get(id) !== p.agency) return null;
  const b = brandContext(conn, u, id);
  return b && b.used > 0 ? b : null;
}

export type BrandChoices = { options: { id: number; name: string }[]; /** Pilihan terakhir pengguna di ruang ini. */ last: number | null };

/** Brand yang bisa dipilih di ruang tanpa brand; kosong bila proyeknya sudah punya brand. */
export function brandChoices(conn: DB, u: Actor, projectId: number): BrandChoices {
  const p = projectOf(conn, u, projectId);
  if (!p || p.brand_id) return { options: [], last: null };
  const options = conn
    .prepare(
      `SELECT b.id, b.name FROM brands b WHERE b.agency=? AND b.archived_at IS NULL
         AND EXISTS (SELECT 1 FROM brand_entries e WHERE e.brand_id=b.id AND e.archived_at IS NULL AND e.verified_revision_id IS NOT NULL)
       ORDER BY b.name COLLATE NOCASE LIMIT 500`,
    )
    .all(p.agency) as BrandChoices["options"];
  const last = conn.prepare("SELECT brand_id FROM media_jobs WHERE project_id=? AND user_id=? AND kind IN ('image','video') ORDER BY id DESC LIMIT 1").pluck().get(projectId, u.id) as number | null | undefined;
  return { options, last: options.some((b) => b.id === last) ? last! : null };
}

/** Brand yang dipakai saat gambar ini dibuat, supaya ubahannya di ruang tanpa brand memakai brand yang sama. */
export const imageBrand = (conn: DB, projectId: number, fileId: number): number | null =>
  (conn.prepare("SELECT brand_id FROM media_jobs WHERE project_id=? AND file_id=? ORDER BY id DESC LIMIT 1").pluck().get(projectId, fileId) as number | null | undefined) ?? null;

export const DIRECTION_MAX = 700;
/** Sisa ruang paling sedikit untuk arahan brand di dalam batas panjang prompt. */
const DIRECTION_MIN = 150;
const HEAD = "\n\nBrand direction (applies to everything the request above leaves open):\n";

export type DirectionAsk = { kind: "image" | "video" | "model"; request: string; brand: string; edit: boolean; marked: boolean; max: number };

/**
 * Prompt untuk model: teks pengguna apa adanya, lalu arahan brand. `ask` = lib/ai.ts brandDirection. Teks yang
 * terlalu panjang ditolak, bukan dikirim diam-diam tanpa brand.
 */
export async function brandPrompt(
  p: { kind: DirectionAsk["kind"]; text: string; brand: BrandContext; edit?: boolean; marked?: boolean; max: number },
  ask: (d: DirectionAsk) => Promise<string | null>,
): Promise<{ ok: true; prompt: string } | { ok: false; error: string }> {
  const room = Math.min(DIRECTION_MAX, p.max - p.text.length - HEAD.length);
  if (room < DIRECTION_MIN) {
    const limit = p.max - HEAD.length - DIRECTION_MIN;
    return { ok: false, error: m(`Persingkat deskripsi menjadi maksimal ${limit} karakter agar acuan brand dapat disertakan.`, `Shorten the description to ${limit} characters or fewer so the brand reference can be included.`) };
  }
  const raw = (await ask({ kind: p.kind, request: p.text, brand: p.brand.text, edit: p.edit ?? false, marked: p.marked ?? false, max: room }))?.trim();
  if (!raw) return { ok: true, prompt: p.text };
  return { ok: true, prompt: `${p.text}${HEAD}${clipSentence(raw, room)}` };
}

/** Potong di akhir kalimat atau kata, supaya kode warna atau larangan tidak terbaca separuh. */
function clipSentence(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(".\n"), cut.lastIndexOf("\n"));
  return end > max / 2 ? cut.slice(0, end + 1).trim() : cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).trim();
}

/** Brand yang sudah dibaca Sora di jawaban ini. `brandFresh` = baru dibaca di putaran alat yang sama. */
export type BrandChat = { kind: "proyek" | "brand" | "umum"; brandId?: number | null; brandRead?: number | null; brandFresh?: boolean };

/**
 * Tahan pembuatan media sampai Sora membaca brand proyek tujuannya. null = boleh lanjut. Prompt yang ditulis di
 * putaran yang sama dengan pembacaan (beberapa alat dipanggil sekaligus) belum memakai brand, jadi ikut ditahan.
 */
export function brandGate(conn: DB, u: Actor, chat: BrandChat, projectId: number): string | null {
  const b = mediaBrand(conn, u, projectId);
  if (!b || chat.brandId === b.brandId) return null;
  if (chat.kind !== "umum") return `Belum dibuat: proyek ini milik brand ${b.name}. Minta pengguna memintanya di chat umum atau di chat proyek itu, supaya pengetahuan antarbrand tidak tercampur.`;
  if (chat.brandRead && chat.brandRead !== b.brandId) return `Belum dibuat: proyek ini milik brand ${b.name}, sedangkan jawaban ini sudah memakai brand lain. Minta pengguna memintanya di pesan terpisah.`;
  if (chat.brandRead === b.brandId && !chat.brandFresh) return null;
  const known = chat.brandRead === b.brandId;
  chat.brandRead = b.brandId;
  chat.brandFresh = true;
  return `Belum dibuat: proyek ini memakai brand ${b.name}, jadi promptnya harus mengikuti pengetahuan resmi brand itu. Tulis ulang prompt (warna, gaya visual, suasana, target audiens, dan larangan yang relevan; permintaan pengguna tetap didahulukan, dan untuk ubah gambar hanya perubahan yang diminta), lalu langsung panggil alat ini lagi tanpa bertanya ke pengguna.${known ? "" : `\n\n${b.text}`}`;
}

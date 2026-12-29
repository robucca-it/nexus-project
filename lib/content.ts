// Logika alur konten (strategi, paket konten, approval klien) yang tidak
// bergantung pada Next.js, supaya bisa diuji langsung dengan node --test.
import crypto from "node:crypto";
import type { DB } from "./db.ts";
import { m, plural } from "./i18n.ts";

export type Pillar = { name: string; goal: string; share: number };

const MAX_PILLARS = 8;

/** Baca kolom JSON pilar dengan aman (data lama/rusak -> []). */
export function parsePillars(json: string | null | undefined): Pillar[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    if (!Array.isArray(v)) return [];
    return cleanPillars(v.map((p) => ({ name: p?.name, goal: p?.goal, share: p?.share })));
  } catch {
    return [];
  }
}

/** Normalisasi pilar dari form atau AI: buang baris kosong, potong panjang, jepit porsi 0-100. */
export function cleanPillars(rows: { name: unknown; goal: unknown; share: unknown }[]): Pillar[] {
  const out: Pillar[] = [];
  for (const r of rows) {
    const name = typeof r.name === "string" ? r.name.trim().slice(0, 60) : "";
    if (!name) continue;
    const goal = typeof r.goal === "string" ? r.goal.trim().slice(0, 300) : "";
    const n = Number(r.share);
    const share = Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 0;
    out.push({ name, goal, share });
    if (out.length === MAX_PILLARS) break;
  }
  return out;
}

export function pillarsFromForm(fd: FormData): Pillar[] {
  const names = fd.getAll("pillar_name");
  const goals = fd.getAll("pillar_goal");
  const shares = fd.getAll("pillar_share");
  return cleanPillars(names.map((name, i) => ({ name, goal: goals[i], share: shares[i] })));
}

/** Daftar teks satu-item-per-baris <-> array. */
export function toLines(items: string[] | null | undefined): string | null {
  const t = (items ?? []).map((s) => s.trim()).filter(Boolean);
  return t.length ? t.join("\n") : null;
}
export function fromLines(text: string | null | undefined): string[] {
  return (text ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
}

export function parseCaptionAlts(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
  } catch {
    return [];
  }
}

/** Hashtag dirapikan: diawali #, tanpa spasi, unik, maks 30 (batas Instagram). */
export function normalizeHashtags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = raw.trim().replace(/^#+/, "").replace(/\s+/g, "");
    if (!t) continue;
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(`#${t}`);
    if (out.length === 30) break;
  }
  return out;
}

// ---------- Caption per platform ----------
/** Hashtag dari AI: Instagram dan TikTok hanya menghitung lima hashtag per konten sejak akhir 2025. */
export const AI_HASHTAGS = 5;

/** Gaya caption per platform untuk prompt AI. */
export const CAPTION_RULES: Record<string, string> = {
  "Instagram Feed": "kalimat pertama harus kuat berdiri sendiri karena sisanya tersembunyi di balik \"selengkapnya\"; setelah itu boleh bercerita dalam paragraf pendek",
  "Instagram Reels": "1-3 kalimat pendek yang melengkapi video, bukan mengulang naskahnya",
  "Instagram Story": "teks di layar, paling banyak 15 kata, tanpa hashtag",
  TikTok: "1-2 kalimat dengan gaya percakapan; kata yang mungkin dicari orang ditulis di awal",
};

/** Platform kedua untuk konten yang sama, bila visualnya bisa dipakai ulang; null = tidak ada. */
export function crossPlatform(platform: string, mimes: string[]): string | null {
  if (platform === "Instagram Feed" || platform === "Instagram Reels") return "TikTok";
  if (platform !== "TikTok") return null;
  return mimes.length > 0 && mimes.every((m) => m.startsWith("image/")) ? "Instagram Feed" : "Instagram Reels";
}

export type CrossCaption = { platform: string; caption: string; hashtags: string };
export function parseCross(json: string | null | undefined): CrossCaption | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json);
    return typeof v?.platform === "string" && Object.hasOwn(CAPTION_RULES, v.platform) && typeof v.caption === "string" && v.caption.trim() !== ""
      ? { platform: v.platform, caption: v.caption, hashtags: typeof v.hashtags === "string" ? v.hashtags : "" } : null;
  } catch {
    return null;
  }
}

// ---------- Revisi ----------
export type RevisionState = { count: number; limit: number | null; over: boolean; label: string };

/**
 * Batas revisi belum ditetapkan client (pertanyaan terbuka). Karena itu aplikasi
 * tidak memblokir: hanya menandai bila jumlah revisi sudah melewati batas yang
 * diisi tim di proyek. `limit` null = belum ditentukan.
 */
export function revisionState(count: number, limit: number | null): RevisionState {
  if (limit == null) return { count, limit, over: false, label: m(`${count}x revisi · batas belum ditentukan`, `${count} ${plural(count, "revision")} · limit not set`) };
  return { count, limit, over: count > limit, label: m(`${count} dari ${limit} revisi`, `${count} of ${limit} revisions`) };
}

export function revisionCounts(conn: DB, contentIds: number[]): Map<number, number> {
  const m = new Map<number, number>();
  if (!contentIds.length) return m;
  const rows = conn
    .prepare(
      `SELECT content_id, COUNT(*) AS n FROM content_feedback
       WHERE kind='revisi' AND content_id IN (SELECT value FROM json_each(?)) GROUP BY content_id`,
    )
    .all(JSON.stringify(contentIds)) as { content_id: number; n: number }[];
  for (const r of rows) m.set(r.content_id, r.n);
  return m;
}

// ---------- Link pratinjau klien ----------
const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

export function newReviewToken(): string {
  return crypto.randomBytes(16).toString("base64url"); // 128 bit, 22 karakter
}
export function isTokenShape(t: unknown): t is string {
  return typeof t === "string" && TOKEN_RE.test(t);
}

export type ReviewLink = { id: number; project_id: number; month: string; expires_at: string };

/** Link yang masih berlaku (belum dicabut, belum kedaluwarsa). `now` dalam ISO UTC. */
export function findActiveLink(conn: DB, token: unknown, now = new Date()): ReviewLink | null {
  if (!isTokenShape(token)) return null;
  const row = conn
    .prepare("SELECT id, project_id, month, expires_at FROM review_links WHERE token=? AND revoked=0")
    .get(token) as ReviewLink | undefined;
  if (!row || row.expires_at <= now.toISOString()) return null;
  return row;
}

export type Decision = "setuju" | "revisi";
export type DecisionResult = { ok: true; status: "disetujui" | "revisi" } | { ok: false; error: string };

/**
 * Catat keputusan klien untuk satu konten. Hanya konten milik proyek+bulan link
 * itu dan berstatus "review_klien" yang bisa diputuskan, jadi token satu klien
 * tidak bisa menyentuh konten klien lain, dan klik ganda tidak menghitung revisi dua kali.
 */
export function recordClientDecision(
  conn: DB,
  p: { token: unknown; contentId: number; decision: Decision; author: string | null; body: string | null; now?: Date },
): DecisionResult {
  const tx = conn.transaction((): DecisionResult => {
    const link = findActiveLink(conn, p.token, p.now);
    if (!link) return { ok: false, error: m("Tautan sudah tidak aktif. Silakan minta tautan baru kepada tim Studio Narta.", "This link is no longer active. Please request a new one from the Studio Narta team.") };
    const item = conn
      .prepare("SELECT id, status FROM content_items WHERE id=? AND project_id=? AND substr(publish_date,1,7)=?")
      .get(p.contentId, link.project_id, link.month) as { id: number; status: string } | undefined;
    if (!item) return { ok: false, error: m("Konten tidak ditemukan.", "Content not found.") };
    if (item.status !== "review_klien") return { ok: false, error: m("Konten ini sudah diputuskan atau sedang direvisi oleh tim.", "This content has already been decided or is being revised by the team.") };
    const body = p.body?.trim() || null;
    if (p.decision === "revisi" && (!body || body.length < 3)) return { ok: false, error: m("Catatan revisi wajib diisi.", "Revision notes are required.") };
    conn
      .prepare("INSERT INTO content_feedback (content_id, link_id, kind, author, body) VALUES (?, ?, ?, ?, ?)")
      .run(item.id, link.id, p.decision, p.author?.trim().slice(0, 80) || null, body?.slice(0, 2000) ?? null);
    const status = p.decision === "setuju" ? "disetujui" : "revisi";
    conn.prepare("UPDATE content_items SET status=? WHERE id=?").run(status, item.id);
    return { ok: true, status };
  });
  return tx.immediate();
}

// ---------- Simpan suntingan tim ----------
export type ContentEdit = {
  id: number;
  /** Status yang terlihat di form saat halaman dibuka. */
  seenStatus: string;
  /** Status yang dipilih di form. */
  status: string;
  caption: string | null;
  publishDate: string | null;
  hook: string | null;
  script: string | null;
  hashtags: string | null;
  cta: string | null;
  shotList: string | null;
  revisionTodo: string | null;
};
export type ContentEditResult = { found: false } | { found: true; status: string; conflict: boolean };

/**
 * Simpan suntingan tim atas satu konten. Status hanya diubah jika di database masih
 * sama dengan status yang dilihat tim saat membuka form. Jika klien (atau anggota tim
 * lain) sudah mengubahnya, isi tetap disimpan tetapi status di database dipertahankan,
 * supaya persetujuan klien tidak tertimpa form lama.
 */
export function saveContentEdit(conn: DB, e: ContentEdit): ContentEditResult {
  const tx = conn.transaction((): ContentEditResult => {
    const cur = conn.prepare("SELECT status FROM content_items WHERE id=?").pluck().get(e.id) as string | undefined;
    if (cur === undefined) return { found: false };
    const stale = cur !== e.seenStatus;
    const status = stale ? cur : e.status;
    conn
      .prepare(
        `UPDATE content_items SET status=?, caption=?, publish_date=COALESCE(?, publish_date), hook=?, script=?, hashtags=?, cta=?,
           shot_list=?, revision_todo=? WHERE id=?`,
      )
      .run(status, e.caption, e.publishDate, e.hook, e.script, e.hashtags, e.cta, e.shotList, e.revisionTodo, e.id);
    return { found: true, status, conflict: stale && e.status !== e.seenStatus && e.status !== cur };
  });
  return tx.immediate();
}

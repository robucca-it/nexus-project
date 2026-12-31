// Moodboard proyek: gambar referensi (berkas proyek bertanda board), catatan, dan tautan.
// Tidak bergantung pada Next.js.
import type { DB } from "./db.ts";
import { avatarUrl } from "./avatars.ts";
import { m } from "./i18n.ts";
import { modelMaterials } from "./model3d.ts";
import type { SheetMaterial } from "./media.ts";

export const MAX_BOARD_NOTES = 300;

export type BoardImage = { id: number; name: string; uploader: string | null; ai: number };
export type BoardNote = { id: number; title: string; body: string | null; url: string | null; ai_generated: number; author: string | null };

/** Gambar referensi yang siap tampil, terbaru dulu. */
export function boardImages(conn: DB, projectId: number, limit = 200): BoardImage[] {
  return conn
    .prepare(`SELECT f.id, f.name, u.name AS uploader, EXISTS (SELECT 1 FROM media_jobs j WHERE j.file_id=f.id) AS ai FROM files f LEFT JOIN users u ON u.id=f.uploaded_by
      WHERE f.project_id=? AND f.board=1 AND f.status='ready' ORDER BY f.id DESC LIMIT ?`)
    .all(projectId, limit) as BoardImage[];
}

export function boardNotes(conn: DB, projectId: number): BoardNote[] {
  return conn
    .prepare(`SELECT n.id, n.title, n.body, n.url, n.ai_generated, u.name AS author FROM moodboard_notes n LEFT JOIN users u ON u.id=n.created_by
      WHERE n.project_id=? ORDER BY n.id DESC`)
    .all(projectId) as BoardNote[];
}

/**
 * Tautan referensi hanya boleh http(s): alamat ini dirender sebagai href, jadi skema lain
 * (javascript:, data:, file:) ditolak. Dikembalikan dalam bentuk yang sudah dinormalkan.
 */
export function cleanUrl(raw: string | null | undefined): { ok: true; url: string | null } | { ok: false } {
  const t = raw?.trim() ?? "";
  if (!t) return { ok: true, url: null };
  if (t.length > 2000) return { ok: false };
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return { ok: false };
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || !u.hostname || u.username || u.password) return { ok: false };
  return { ok: true, url: u.href };
}

const text = (s: string | null | undefined, max: number) => (s ?? "").replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);

export function addBoardNote(
  conn: DB, projectId: number, userId: number, input: { title: string | null; body: string | null; url: string | null },
): { ok: true } | { ok: false; error: string } {
  const title = text(input.title, 160).replace(/\n/g, " ");
  if (!title) return { ok: false, error: m("Judul catatan wajib diisi.", "Note title is required.") };
  const url = cleanUrl(input.url);
  if (!url.ok) return { ok: false, error: m("Tautan harus berupa alamat web lengkap yang diawali https:// atau http://.", "The link must be a full web address starting with https:// or http://.") };
  const count = conn.prepare("SELECT COUNT(*) FROM moodboard_notes WHERE project_id=?").pluck().get(projectId) as number;
  if (count >= MAX_BOARD_NOTES) return { ok: false, error: m(`Jumlah catatan sudah mencapai batas (${MAX_BOARD_NOTES}). Hapus yang tidak digunakan terlebih dahulu.`, `The limit of ${MAX_BOARD_NOTES} notes has been reached. Delete unused ones first.`) };
  conn.prepare("INSERT INTO moodboard_notes (project_id, title, body, url, created_by) VALUES (?, ?, ?, ?, ?)").run(projectId, title, text(input.body, 2000) || null, url.url, userId);
  return { ok: true };
}

export function deleteBoardNote(conn: DB, projectId: number, id: number): boolean {
  return conn.prepare("DELETE FROM moodboard_notes WHERE id=? AND project_id=?").run(id, projectId).changes === 1;
}

export type ConceptDirection = { name: string; mood: string; materials: string[]; colors: string[]; keywords: string[] };

/** Simpan arah konsep dari AI sebagai catatan berlabel AI (teks saja, tanpa tautan). */
export function insertConcepts(conn: DB, projectId: number, userId: number, directions: ConceptDirection[]): { ok: true; items: number } | { ok: false; error: string } {
  return conn.transaction(() => {
    const count = conn.prepare("SELECT COUNT(*) FROM moodboard_notes WHERE project_id=?").pluck().get(projectId) as number;
    const ins = conn.prepare("INSERT INTO moodboard_notes (project_id, title, body, ai_generated, created_by) VALUES (?, ?, ?, 1, ?)");
    const list = (label: string, xs: string[]) => {
      const v = xs.map((x) => text(x, 80).replace(/\n/g, " ")).filter(Boolean).slice(0, 8);
      return v.length ? `${label}: ${v.join(", ")}` : "";
    };
    let n = 0;
    for (const d of directions.slice(0, 5)) {
      const name = text(d.name, 120).replace(/\n/g, " ");
      const body = [text(d.mood, 900), list("Material", d.materials), list("Warna", d.colors), list("Kata kunci referensi", d.keywords)].filter(Boolean).join("\n");
      if (!name || !body || count + n >= MAX_BOARD_NOTES) continue;
      ins.run(projectId, `Arah konsep: ${name}`, body, userId);
      n++;
    }
    if (n === 0) return { ok: false as const, error: m("Hasil AI tidak dapat digunakan. Coba lagi atau lengkapi lingkup pekerjaan.", "The AI result could not be used. Try again or add more detail to the scope.") };
    return { ok: true as const, items: n };
  })();
}

// ---- Gambar konsep dari AI (lewat lib/media.ts, hasilnya berkas board)

/** Paling banyak catatan yang ikut ke prompt; sisanya diabaikan supaya konteks tetap pendek. */
export const MAX_BRIEF_NOTES = 30;
const BRIEF_NOTE_TEXT = 600;
const BRIEF_ROWS = 80;

/**
 * Bahan papan material: judul dan scope proyek, catatan moodboard yang dipilih, daftar pembelian, uraian RAB, dan nama
 * material di model 3D (hanya milik proyek ini). Isi yang ditulis AI ditandai, supaya tidak dianggap keputusan tim.
 * Harga, jumlah, dan vendor tidak ikut. Tautan tidak ikut: model tidak membukanya.
 */
export function boardBrief(conn: DB, projectId: number, noteIds: number[]): { ok: true; text: string; notes: number; empty: boolean } | { ok: false; error: string } {
  const p = conn.prepare("SELECT title, scope FROM projects WHERE id=?").get(projectId) as { title: string; scope: string | null } | undefined;
  if (!p) return { ok: false, error: m("Proyek tidak ditemukan.", "Project not found.") };
  const ids = [...new Set(noteIds.filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, MAX_BRIEF_NOTES);
  const notes = ids.length
    ? (conn.prepare(`SELECT title, body, ai_generated FROM moodboard_notes WHERE project_id=? AND id IN (${ids.map(() => "?").join(",")}) ORDER BY id`).all(projectId, ...ids) as { title: string; body: string | null; ai_generated: number }[])
    : [];
  const draft = (ai: number) => (ai ? " [usulan AI, belum dipastikan tim]" : "");
  const lines = [`Proyek desain bangunan (WP Build): ${p.title}`, `Scope: ${p.scope?.trim() || "(belum diisi)"}`];
  if (notes.length) lines.push("Catatan moodboard:", ...notes.map((n) => `- ${n.title}${n.body ? `: ${n.body.slice(0, BRIEF_NOTE_TEXT)}` : ""}${draft(n.ai_generated)}`));
  const buys = conn.prepare("SELECT item, spec, status, ai_generated FROM purchases WHERE project_id=? AND status<>'batal' ORDER BY ai_generated, id DESC LIMIT ?").all(projectId, BRIEF_ROWS) as { item: string; spec: string | null; status: string; ai_generated: number }[];
  if (buys.length) lines.push("Daftar pembelian proyek:", ...buys.map((b) => `- ${b.item}${b.spec ? `: ${b.spec}` : ""} (${b.status})${draft(b.ai_generated)}`));
  const rab = conn.prepare("SELECT s.name, i.description, i.ai_generated FROM rab_items i JOIN rab_sections s ON s.id=i.section_id WHERE s.project_id=? ORDER BY i.ai_generated, i.id LIMIT ?").all(projectId, BRIEF_ROWS) as { name: string; description: string; ai_generated: number }[];
  if (rab.length) lines.push("Uraian RAB:", ...rab.map((r) => `- ${r.name}: ${r.description}${draft(r.ai_generated)}`));
  const model = modelMaterials(conn, projectId);
  if (model.length) lines.push(`Nama material di model 3D proyek (dari file, bisa berupa nama bawaan aplikasi): ${model.join("; ")}`);
  return { ok: true, text: lines.join("\n"), notes: notes.length, empty: !notes.length && !p.scope?.trim() && !buys.length && !rab.length };
}

export type BoardJob = { id: number; prompt: string; status: string; error: string | null };

/** Permintaan gambar moodboard yang masih jalan, plus yang gagal dalam sehari terakhir. */
export function boardJobs(conn: DB, projectId: number): BoardJob[] {
  return conn
    .prepare(`SELECT id, prompt, status, error FROM media_jobs WHERE project_id=? AND board=1
      AND (status IN ('queued','running','saving') OR (status='failed' AND created_at > datetime('now','-1 day'))) ORDER BY id DESC LIMIT 10`)
    .all(projectId) as BoardJob[];
}

// ---- Percakapan moodboard: catatan, unggahan, dan gambar AI dalam satu urutan waktu

export const FEED_LIMIT = 150;

/** `at` = waktu UTC untuk urutan; `day` dan `time` dalam WIB untuk ditampilkan. */
type FeedBase = { id: number; authorId: number | null; author: string | null; photo: string | null; at: string; day: string; time: string };
export type FeedEntry = FeedBase & (
  | { t: "note"; title: string; body: string | null; url: string | null; ai: number }
  | { t: "image"; name: string; /** 1 bila formatnya bisa diolah model gambar (bukan GIF). */ editable: number }
  | { t: "gen"; request: string | null; status: string; error: string | null; fileId: number | null; source: string | null; sourceId: number | null; ratio: string | null; marked: number; finishedTime: string | null; /** Isi papan material dan asalnya. */ materials: SheetMaterial[]; /** Temuan pemeriksaan papan. */ check: string[] }
);

const authorAt = (at: string) => `u.id AS authorId, u.name AS author, u.avatar, ${at} AS at, strftime('%Y-%m-%d', ${at}, '+7 hours') AS day, strftime('%H:%M', ${at}, '+7 hours') AS time`;

/**
 * Isi moodboard sebagai percakapan, terlama dulu (yang terbaru di bawah, dekat kotak tulis).
 * Gambar hasil AI tampil lewat permintaannya, bukan dua kali sebagai unggahan. Permintaan yang
 * dibatalkan, atau yang selesai tetapi gambarnya sudah dihapus, tidak tampil.
 */
export function boardFeed(conn: DB, projectId: number, limit = FEED_LIMIT): FeedEntry[] {
  type Row = Omit<FeedBase, "photo"> & { avatar: string | null };
  const notes = conn
    .prepare(`SELECT 'note' AS t, n.id, n.title, n.body, n.url, n.ai_generated AS ai, ${authorAt("n.created_at")}
      FROM moodboard_notes n LEFT JOIN users u ON u.id=n.created_by WHERE n.project_id=? ORDER BY n.id DESC LIMIT ?`)
    .all(projectId, limit) as Row[];
  const images = conn
    .prepare(`SELECT 'image' AS t, f.id, f.name, f.mime IN ('image/jpeg','image/png','image/webp') AS editable, ${authorAt("f.created_at")} FROM files f LEFT JOIN users u ON u.id=f.uploaded_by
      WHERE f.project_id=? AND f.board=1 AND f.status='ready' AND NOT EXISTS (SELECT 1 FROM media_jobs j WHERE j.file_id=f.id OR (j.board=1 AND j.source_file_id=f.id)) ORDER BY f.id DESC LIMIT ?`)
    .all(projectId, limit) as Row[];
  const gens = conn
    .prepare(`SELECT 'gen' AS t, j.id, j.request, j.status, j.error, f.id AS fileId, s.name AS source, CASE WHEN s.status='ready' THEN s.id END AS sourceId, json_extract(j.params,'$.ratio') AS ratio, j.mark IS NOT NULL AS marked, json_extract(j.params,'$.materials') AS materials, json_extract(j.params,'$.check') AS 'check', strftime('%H:%M', j.finished_at, '+7 hours') AS finishedTime, ${authorAt("j.created_at")}
      FROM media_jobs j LEFT JOIN users u ON u.id=j.user_id LEFT JOIN files f ON f.id=j.file_id AND f.status='ready' LEFT JOIN files s ON s.id=j.source_file_id
      WHERE j.project_id=? AND j.board=1 AND j.status <> 'cancelled' AND NOT (j.status='done' AND f.id IS NULL) ORDER BY j.id DESC LIMIT ?`)
    .all(projectId, limit) as (Row & { materials: string | null; check: string | null })[];
  const parsed = gens.map((g) => ({ ...g, materials: g.materials ? JSON.parse(g.materials) : [], check: g.check ? JSON.parse(g.check) : [] }));
  return [...notes, ...images, ...parsed].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-limit)
    .map(({ avatar, ...e }) => ({ ...e, photo: avatarUrl(e.authorId, avatar) }) as FeedEntry);
}

/**
 * Teks dari kotak tulis menjadi catatan: baris pertama = judul, sisanya isi, tautan http(s) pertama
 * diambil sebagai link (dan dibuang dari isi).
 */
export function noteFromText(raw: string | null): { title: string | null; body: string | null; url: string | null } {
  const t = (raw ?? "").replace(/\r\n?/g, "\n").trim();
  const m = /https?:\/\/[^\s<>"']+/.exec(t);
  const rest = (m ? t.replace(m[0], "") : t).split("\n").map((l) => l.trim());
  const first = rest.findIndex((l) => l.length > 0);
  if (first < 0) return { title: m ? new URL(m[0]).hostname : null, body: null, url: m?.[0] ?? null };
  const line = rest[first];
  const title = line.length > 160 ? `${line.slice(0, 157)}…` : line;
  const body = [line.length > 160 ? line : "", ...rest.slice(first + 1)].join("\n").trim() || null;
  return { title, body, url: m?.[0] ?? null };
}

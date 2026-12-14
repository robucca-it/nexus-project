// Moodboard proyek: gambar referensi (berkas proyek bertanda board), catatan, dan tautan.
// Tidak bergantung pada Next.js.
import type { DB } from "./db.ts";

export const MAX_BOARD_NOTES = 300;

export type BoardImage = { id: number; name: string; uploader: string | null };
export type BoardNote = { id: number; title: string; body: string | null; url: string | null; ai_generated: number; author: string | null };

/** Gambar referensi yang siap tampil, terbaru dulu. */
export function boardImages(conn: DB, projectId: number, limit = 200): BoardImage[] {
  return conn
    .prepare(`SELECT f.id, f.name, u.name AS uploader FROM files f LEFT JOIN users u ON u.id=f.uploaded_by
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
  if (!title) return { ok: false, error: "Isi judul catatan dulu." };
  const url = cleanUrl(input.url);
  if (!url.ok) return { ok: false, error: "Tautan harus alamat web lengkap yang diawali https:// atau http://." };
  const count = conn.prepare("SELECT COUNT(*) FROM moodboard_notes WHERE project_id=?").pluck().get(projectId) as number;
  if (count >= MAX_BOARD_NOTES) return { ok: false, error: `Catatan moodboard sudah ${MAX_BOARD_NOTES}. Hapus yang tidak dipakai dulu.` };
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
    if (n === 0) return { ok: false as const, error: "AI tidak menghasilkan arah konsep yang bisa dipakai. Coba lagi atau lengkapi scope proyek." };
    return { ok: true as const, items: n };
  })();
}

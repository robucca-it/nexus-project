// Presentasi proyek: beberapa dek per proyek, tiap dek berisi slide berurutan (judul, isi teks,
// satu gambar dari berkas proyek). Dipakai kedua divisi. Tidak bergantung pada Next.js.
import type { DB } from "./db.ts";
import { m } from "./i18n.ts";

export const MAX_DECKS = 30;
export const MAX_SLIDES = 60;
export const MAX_SLIDE_TITLE = 120;
/** Isi slide dibatasi supaya muat di satu layar 16:9 tanpa terpotong. */
export const MAX_SLIDE_BODY = 600;
export const MAX_SLIDE_LINES = 8;

const IMAGE_MIME = /^image\/(jpeg|png|webp|gif)$/;

export type Deck = { id: number; title: string; ai_generated: number; slides: number; creator: string | null; updated_at: string };
export type Slide = { id: number; position: number; title: string; body: string; file_id: number | null };
export type DeckDetail = { id: number; title: string; ai_generated: number; slides: Slide[] };
export type DeckImage = { id: number; name: string };
type Result = { ok: true } | { ok: false; error: string };

const line = (s: string | null | undefined, max: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const block = (s: string | null | undefined) => (s ?? "").replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").split("\n").map((l) => l.trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();

export function listDecks(conn: DB, projectId: number): Deck[] {
  return conn
    .prepare(`SELECT d.id, d.title, d.ai_generated, d.updated_at, u.name AS creator, (SELECT COUNT(*) FROM deck_slides s WHERE s.deck_id=d.id) AS slides
      FROM decks d LEFT JOIN users u ON u.id=d.created_by WHERE d.project_id=? ORDER BY d.id DESC`)
    .all(projectId) as Deck[];
}

/** Dek beserta slidenya, atau null bila dek itu bukan milik proyek ini. */
export function getDeck(conn: DB, projectId: number, deckId: number): DeckDetail | null {
  const d = conn.prepare("SELECT id, title, ai_generated FROM decks WHERE id=? AND project_id=?").get(deckId, projectId) as Omit<DeckDetail, "slides"> | undefined;
  if (!d) return null;
  // Gambar slide hanya dihitung bila berkasnya masih siap.
  const slides = conn
    .prepare(`SELECT s.id, s.position, s.title, s.body, (SELECT f.id FROM files f WHERE f.id=s.file_id AND f.status='ready') AS file_id
      FROM deck_slides s WHERE s.deck_id=? ORDER BY s.position, s.id`)
    .all(deckId) as Slide[];
  return { ...d, slides };
}

/** Gambar proyek yang bisa dipasang di slide: berkas proyek berjenis gambar, terbaru dulu. */
export function deckImages(conn: DB, projectId: number, limit = 200): DeckImage[] {
  return (conn.prepare("SELECT id, name, mime FROM files WHERE project_id=? AND status='ready' ORDER BY id DESC LIMIT 1000").all(projectId) as (DeckImage & { mime: string })[])
    .filter((f) => IMAGE_MIME.test(f.mime))
    .slice(0, limit)
    .map(({ id, name }) => ({ id, name }));
}

const touch = (conn: DB, deckId: number) => conn.prepare("UPDATE decks SET updated_at=datetime('now') WHERE id=?").run(deckId);
const owns = (conn: DB, projectId: number, deckId: number) => conn.prepare("SELECT 1 FROM decks WHERE id=? AND project_id=?").get(deckId, projectId) !== undefined;
const NOT_FOUND = { ok: false as const, error: m("Presentasi tidak ditemukan atau sudah dihapus.", "The presentation was not found or has been deleted.") };

export function createDeck(conn: DB, projectId: number, userId: number, rawTitle: string | null): { ok: true; id: number } | { ok: false; error: string } {
  const title = line(rawTitle, MAX_SLIDE_TITLE);
  if (!title) return { ok: false, error: m("Judul presentasi wajib diisi.", "Presentation title is required.") };
  return conn.transaction(() => {
    const count = conn.prepare("SELECT COUNT(*) FROM decks WHERE project_id=?").pluck().get(projectId) as number;
    if (count >= MAX_DECKS) return { ok: false as const, error: m(`Jumlah presentasi sudah mencapai batas (${MAX_DECKS}). Hapus yang tidak digunakan terlebih dahulu.`, `The limit of ${MAX_DECKS} presentations has been reached. Delete unused ones first.`) };
    const id = Number(conn.prepare("INSERT INTO decks (project_id, title, created_by) VALUES (?, ?, ?)").run(projectId, title, userId).lastInsertRowid);
    // Slide pertama = sampul, supaya dek baru tidak kosong.
    conn.prepare("INSERT INTO deck_slides (deck_id, position, title) VALUES (?, 1, ?)").run(id, title);
    return { ok: true as const, id };
  })();
}

export function renameDeck(conn: DB, projectId: number, deckId: number, rawTitle: string | null): Result {
  const title = line(rawTitle, MAX_SLIDE_TITLE);
  if (!title) return { ok: false, error: m("Judul presentasi wajib diisi.", "Presentation title is required.") };
  return conn.prepare("UPDATE decks SET title=?, updated_at=datetime('now') WHERE id=? AND project_id=?").run(title, deckId, projectId).changes === 1 ? { ok: true } : NOT_FOUND;
}

export function deleteDeck(conn: DB, projectId: number, deckId: number): boolean {
  return conn.prepare("DELETE FROM decks WHERE id=? AND project_id=?").run(deckId, projectId).changes === 1;
}

export function addSlide(conn: DB, projectId: number, deckId: number): { ok: true; id: number } | { ok: false; error: string } {
  return conn.transaction(() => {
    if (!owns(conn, projectId, deckId)) return NOT_FOUND;
    const s = conn.prepare("SELECT COUNT(*) AS n, COALESCE(MAX(position), 0) AS last FROM deck_slides WHERE deck_id=?").get(deckId) as { n: number; last: number };
    if (s.n >= MAX_SLIDES) return { ok: false as const, error: m(`Maksimal ${MAX_SLIDES} slide per presentasi.`, `Up to ${MAX_SLIDES} slides per presentation.`) };
    const id = Number(conn.prepare("INSERT INTO deck_slides (deck_id, position) VALUES (?, ?)").run(deckId, s.last + 1).lastInsertRowid);
    touch(conn, deckId);
    return { ok: true as const, id };
  })();
}

/** Simpan isi satu slide. `fileId` harus berkas gambar milik proyek yang sama, atau null untuk tanpa gambar. */
export function saveSlide(
  conn: DB, projectId: number, deckId: number, slideId: number, input: { title: string | null; body: string | null; fileId: number | null },
): Result {
  const title = line(input.title, MAX_SLIDE_TITLE);
  const body = block(input.body);
  if (body.length > MAX_SLIDE_BODY) return { ok: false, error: m(`Isi slide terlalu panjang (${body.length}/${MAX_SLIDE_BODY} karakter). Bagi menjadi dua slide.`, `The slide content is too long (${body.length}/${MAX_SLIDE_BODY} characters). Split it into two slides.`) };
  if (body.split("\n").length > MAX_SLIDE_LINES) return { ok: false, error: m(`Maksimal ${MAX_SLIDE_LINES} baris per slide. Bagi menjadi dua slide.`, `Up to ${MAX_SLIDE_LINES} lines per slide. Split it into two slides.`) };
  return conn.transaction(() => {
    if (!owns(conn, projectId, deckId)) return NOT_FOUND;
    if (input.fileId !== null) {
      const f = conn.prepare("SELECT mime FROM files WHERE id=? AND project_id=? AND status='ready'").get(input.fileId, projectId) as { mime: string } | undefined;
      if (!f || !IMAGE_MIME.test(f.mime)) return { ok: false as const, error: m("Gambar tidak ditemukan di proyek ini. Pilih kembali.", "The image was not found in this project. Select another.") };
    }
    const done = conn.prepare("UPDATE deck_slides SET title=?, body=?, file_id=? WHERE id=? AND deck_id=?").run(title, body, input.fileId, slideId, deckId).changes === 1;
    if (!done) return { ok: false as const, error: m("Slide tidak ditemukan atau sudah dihapus.", "The slide was not found or has been deleted.") };
    touch(conn, deckId);
    return { ok: true as const };
  })();
}

/** Geser satu slide satu langkah ke atas (-1) atau ke bawah (1). Di ujung, tidak terjadi apa-apa. */
export function moveSlide(conn: DB, projectId: number, deckId: number, slideId: number, dir: -1 | 1): Result {
  return conn.transaction(() => {
    if (!owns(conn, projectId, deckId)) return NOT_FOUND;
    const ids = conn.prepare("SELECT id FROM deck_slides WHERE deck_id=? ORDER BY position, id").pluck().all(deckId) as number[];
    const i = ids.indexOf(slideId);
    if (i < 0) return { ok: false as const, error: m("Slide tidak ditemukan atau sudah dihapus.", "The slide was not found or has been deleted.") };
    const j = i + dir;
    if (j < 0 || j >= ids.length) return { ok: true as const };
    [ids[i], ids[j]] = [ids[j], ids[i]];
    // Nomori ulang seluruh dek: urutan tetap rapat walau ada slide yang pernah dihapus.
    const set = conn.prepare("UPDATE deck_slides SET position=? WHERE id=?");
    ids.forEach((id, k) => set.run(k + 1, id));
    touch(conn, deckId);
    return { ok: true as const };
  })();
}

export function deleteSlide(conn: DB, projectId: number, deckId: number, slideId: number): Result {
  return conn.transaction(() => {
    if (!owns(conn, projectId, deckId)) return NOT_FOUND;
    const n = conn.prepare("SELECT COUNT(*) FROM deck_slides WHERE deck_id=?").pluck().get(deckId) as number;
    if (n <= 1) return { ok: false as const, error: m("Presentasi harus memiliki minimal satu slide.", "A presentation must have at least one slide.") };
    if (conn.prepare("DELETE FROM deck_slides WHERE id=? AND deck_id=?").run(slideId, deckId).changes !== 1) return { ok: false as const, error: m("Slide tidak ditemukan atau sudah dihapus.", "The slide was not found or has been deleted.") };
    touch(conn, deckId);
    return { ok: true as const };
  })();
}

export type DeckDraft = { title: string; slides: { title: string; points: string[] }[] };

/** Simpan kerangka dari AI sebagai dek baru bertanda draf AI. Hanya teks: tanpa gambar, tanpa kolom lain. */
export function insertDeckDraft(conn: DB, projectId: number, userId: number, draft: DeckDraft): { ok: true; id: number; slides: number } | { ok: false; error: string } {
  const slides = draft.slides
    .slice(0, 20)
    .map((s) => {
      const points = s.points.map((p) => line(p, 160)).filter(Boolean).slice(0, MAX_SLIDE_LINES);
      // Buang butir dari belakang sampai muat di batas isi slide.
      while (points.length && points.map((p) => `- ${p}`).join("\n").length > MAX_SLIDE_BODY) points.pop();
      return { title: line(s.title, MAX_SLIDE_TITLE), body: points.map((p) => `- ${p}`).join("\n") };
    })
    .filter((s) => s.title);
  if (slides.length === 0) return { ok: false, error: m("Hasil AI tidak dapat digunakan. Coba lagi atau lengkapi lingkup pekerjaan.", "The AI result could not be used. Try again or add more detail to the scope.") };
  return conn.transaction(() => {
    const count = conn.prepare("SELECT COUNT(*) FROM decks WHERE project_id=?").pluck().get(projectId) as number;
    if (count >= MAX_DECKS) return { ok: false as const, error: m(`Jumlah presentasi sudah mencapai batas (${MAX_DECKS}). Hapus yang tidak digunakan terlebih dahulu.`, `The limit of ${MAX_DECKS} presentations has been reached. Delete unused ones first.`) };
    const title = line(draft.title, MAX_SLIDE_TITLE) || slides[0].title;
    const id = Number(conn.prepare("INSERT INTO decks (project_id, title, ai_generated, created_by) VALUES (?, ?, 1, ?)").run(projectId, title, userId).lastInsertRowid);
    const ins = conn.prepare("INSERT INTO deck_slides (deck_id, position, title, body) VALUES (?, ?, ?, ?)");
    slides.forEach((s, i) => ins.run(id, i + 1, s.title, s.body));
    return { ok: true as const, id, slides: slides.length };
  })();
}

export type SlideBlock = { kind: "p"; text: string } | { kind: "list"; items: string[] };

/** Isi slide menjadi paragraf dan daftar: baris berawalan "- " atau "• " adalah butir. Teks polos, tanpa markup. */
export function slideBlocks(body: string): SlideBlock[] {
  const out: SlideBlock[] = [];
  for (const raw of body.split("\n")) {
    const l = raw.trim();
    if (!l) continue;
    const m = /^[-•*]\s+(.*)$/.exec(l);
    const lastBlock = out.at(-1);
    if (m) {
      if (lastBlock?.kind === "list") lastBlock.items.push(m[1]);
      else out.push({ kind: "list", items: [m[1]] });
    } else out.push({ kind: "p", text: l });
  }
  return out;
}

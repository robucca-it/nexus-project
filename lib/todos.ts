// To-do pribadi. Setiap fungsi menerima userId pemilik dan hanya menyentuh baris miliknya:
// id milik orang lain diperlakukan seperti tidak ada. Tidak bergantung pada Next.js.
import type { DB } from "./db.ts";
import { isIsoDate } from "./util.ts";
import { m } from "./i18n.ts";

export type Todo = { id: number; title: string; due_date: string | null; done_at: string | null };

// Yang sudah dicentang tetap tampil sebentar supaya salah centang bisa dibatalkan.
const DONE_VISIBLE_DAYS = 7;
const MAX_OPEN = 200;

export function addTodo(conn: DB, userId: number, title: string | null, due: string | null): { ok: true } | { ok: false; error: string } {
  const t = title?.replace(/\s+/g, " ").trim().slice(0, 300);
  if (!t) return { ok: false, error: m("Judul tugas pribadi wajib diisi.", "Personal task title is required.") };
  if (due !== null && !isIsoDate(due)) return { ok: false, error: m("Tanggal tidak valid.", "Invalid date.") };
  const open = conn.prepare("SELECT COUNT(*) FROM todos WHERE user_id=? AND done_at IS NULL").pluck().get(userId) as number;
  if (open >= MAX_OPEN) return { ok: false, error: m(`Jumlah tugas pribadi Anda sudah mencapai batas (${MAX_OPEN}). Selesaikan atau hapus sebagian terlebih dahulu.`, `You have reached the limit of ${MAX_OPEN} personal tasks. Complete or delete some first.`) };
  conn.prepare("INSERT INTO todos (user_id, title, due_date) VALUES (?, ?, ?)").run(userId, t, due);
  return { ok: true };
}

/** Centang atau batalkan centang. */
export function toggleTodo(conn: DB, userId: number, id: number): boolean {
  return conn.prepare("UPDATE todos SET done_at = CASE WHEN done_at IS NULL THEN datetime('now') END WHERE id=? AND user_id=?").run(id, userId).changes === 1;
}

export function deleteTodo(conn: DB, userId: number, id: number): boolean {
  return conn.prepare("DELETE FROM todos WHERE id=? AND user_id=?").run(id, userId).changes === 1;
}

/** To-do terbuka (bertanggal dulu, paling dekat di atas) dan yang baru saja selesai. */
export function listTodos(conn: DB, userId: number): { open: Todo[]; done: Todo[] } {
  const open = conn
    .prepare("SELECT id, title, due_date, done_at FROM todos WHERE user_id=? AND done_at IS NULL ORDER BY due_date IS NULL, due_date, id")
    .all(userId) as Todo[];
  const done = conn
    .prepare(`SELECT id, title, due_date, done_at FROM todos WHERE user_id=? AND done_at >= datetime('now', '-${DONE_VISIBLE_DAYS} days') ORDER BY done_at DESC, id DESC LIMIT 30`)
    .all(userId) as Todo[];
  return { open, done };
}

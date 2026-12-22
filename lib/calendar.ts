// Kalender gabungan: tenggat tugas, jadwal terbit konten, tenggat proyek, dan to-do pribadi
// dalam satu bulan. Semua pasti (tanpa AI) dan dibatasi per divisi lewat `scope` (null = semua).
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import type { DB } from "./db.ts";
import { addDays } from "./util.ts";
import { m } from "./i18n.ts";

export type CalKind = "task" | "content" | "deadline" | "todo";
export type CalItem = {
  date: string; kind: CalKind; title: string;
  /** Keterangan pendek: kode proyek, platform, atau PIC. */
  sub: string;
  href: string;
  /** Sudah beres (tugas selesai, konten terbit, proyek selesai, to-do dicentang). */
  done: boolean;
  /** Lewat tanggal dan belum beres. */
  late: boolean;
};

export const KIND_LABEL: Record<CalKind, string> = {
  deadline: m("Tenggat proyek", "Project due date"), task: m("Tugas", "Task"), content: m("Publikasi konten", "Content publishing"), todo: m("Tugas pribadi", "Personal task"),
};
/** Kepala kolom kisi bulan, Senin dulu (lihat monthWeeks). */
export const DAYS = [m("Sen", "Mon"), m("Sel", "Tue"), m("Rab", "Wed"), m("Kam", "Thu"), m("Jum", "Fri"), m("Sab", "Sat"), m("Min", "Sun")];

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isMonth = (s: unknown): s is string => typeof s === "string" && MONTH_RE.test(s);

/** Geser bulan "YYYY-MM" sebanyak `delta` bulan. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

/** Minggu-minggu (Senin sampai Minggu) yang menutupi satu bulan, termasuk hari bulan tetangga di tepinya. */
export function monthWeeks(month: string): { date: string; inMonth: boolean }[][] {
  const first = `${month}-01`;
  const dow = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7; // Senin = 0
  const weeks: { date: string; inMonth: boolean }[][] = [];
  for (let d = addDays(first, -dow); ; d = addDays(d, 7)) {
    const week = Array.from({ length: 7 }, (_, i) => {
      const date = addDays(d, i);
      return { date, inMonth: date.startsWith(month) };
    });
    if (!week.some((x) => x.inMonth)) break;
    weeks.push(week);
  }
  return weeks;
}

const ORDER: Record<CalKind, number> = { deadline: 0, task: 1, content: 2, todo: 3 };

/**
 * Semua butir kalender dalam satu bulan. Proyek batal dan ditahan tidak ikut.
 * `mine` = hanya tugas yang ditugaskan ke orang ini dan to-do pribadinya (konten dan tenggat
 * proyek tidak punya pemilik perorangan, jadi disembunyikan).
 */
export function monthItems(conn: DB, me: { id: number; scope: string | null }, month: string, today: string, mine = false): CalItem[] {
  const from = `${month}-01`;
  const to = `${shiftMonth(month, 1)}-01`;
  const LIVE = "p.status NOT IN ('batal','ditahan')";
  const items: CalItem[] = [];

  const tasks = conn
    .prepare(
      `SELECT t.title, t.due_date, t.status, p.id AS pid, p.code, u.name AS assignee
       FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN users u ON u.id=t.assignee_id
       WHERE t.due_date >= ? AND t.due_date < ? AND ${LIVE} AND (? IS NULL OR p.agency=?) AND (? = 0 OR t.assignee_id=?)`,
    )
    .all(from, to, me.scope, me.scope, mine ? 1 : 0, me.id) as { title: string; due_date: string; status: string; pid: number; code: string; assignee: string | null }[];
  for (const t of tasks) {
    const done = t.status === "selesai";
    items.push({ date: t.due_date, kind: "task", title: t.title, sub: t.assignee ? `${t.code} · ${t.assignee}` : t.code, href: `/projects/${t.pid}`, done, late: !done && t.due_date < today });
  }

  const todos = conn
    .prepare("SELECT title, due_date, done_at FROM todos WHERE user_id=? AND due_date >= ? AND due_date < ?")
    .all(me.id, from, to) as { title: string; due_date: string; done_at: string | null }[];
  for (const t of todos) {
    const done = t.done_at !== null;
    items.push({ date: t.due_date, kind: "todo", title: t.title, sub: KIND_LABEL.todo, href: "/tasks#todo", done, late: !done && t.due_date < today });
  }

  if (!mine) {
    const content = conn
      .prepare(
        `SELECT c.idea, c.publish_date, c.platform, c.status, p.id AS pid, p.code
         FROM content_items c JOIN projects p ON p.id=c.project_id
         WHERE c.publish_date >= ? AND c.publish_date < ? AND ${LIVE} AND (? IS NULL OR p.agency=?)`,
      )
      .all(from, to, me.scope, me.scope) as { idea: string; publish_date: string; platform: string; status: string; pid: number; code: string }[];
    for (const c of content) {
      const done = c.status === "terbit";
      items.push({ date: c.publish_date, kind: "content", title: c.idea, sub: `${c.code} · ${c.platform}`, href: `/projects/${c.pid}/konten?m=${month}`, done, late: !done && c.publish_date < today });
    }

    const projects = conn
      .prepare(
        `SELECT p.id, p.code, p.title, p.due_date, p.status, c.name AS client
         FROM projects p JOIN clients c ON c.id=p.client_id
         WHERE p.due_date >= ? AND p.due_date < ? AND ${LIVE} AND (? IS NULL OR p.agency=?)`,
      )
      .all(from, to, me.scope, me.scope) as { id: number; code: string; title: string; due_date: string; status: string; client: string }[];
    for (const p of projects) {
      const done = p.status === "selesai";
      items.push({ date: p.due_date, kind: "deadline", title: p.title, sub: m(`Tenggat proyek · ${p.code} · ${p.client}`, `Project due date · ${p.code} · ${p.client}`), href: `/projects/${p.id}`, done, late: !done && p.due_date < today });
    }
  }

  return items.sort((a, b) => a.date.localeCompare(b.date) || ORDER[a.kind] - ORDER[b.kind] || a.title.localeCompare(b.title));
}

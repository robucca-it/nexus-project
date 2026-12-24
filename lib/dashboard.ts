// Query untuk dashboard. Semua pasti (tanpa AI) dan dibatasi per divisi lewat `scope`
// (null = semua agency). Proyek batal/ditahan/selesai tidak dihitung.
import type { DB } from "./db.ts";
import { addDays } from "./util.ts";

const ACTIVE = "p.status NOT IN ('batal','selesai','ditahan')";

export type UpcomingTask = {
  id: number; title: string; status: string; due_date: string; pid: number; code: string; project: string; agency: string;
  client: string; assignee_id: number | null; assignee: string | null; assignee_avatar: string | null;
};

/** Tugas belum selesai dengan tenggat sampai `until`. Yang sudah lewat tenggat (terlambat) ikut, diurutkan paling awal. */
export function upcomingTasks(conn: DB, scope: string | null, until: string, picId: number | null): UpcomingTask[] {
  return conn
    .prepare(
      `SELECT t.id, t.title, t.status, t.due_date, p.id AS pid, p.code, p.title AS project, p.agency, c.name AS client, t.assignee_id, u.name AS assignee, u.avatar AS assignee_avatar
       FROM tasks t JOIN projects p ON p.id=t.project_id JOIN clients c ON c.id=p.client_id LEFT JOIN users u ON u.id=t.assignee_id
       WHERE t.status!='selesai' AND t.due_date IS NOT NULL AND t.due_date <= ? AND ${ACTIVE}
         AND (? IS NULL OR p.agency=?) AND (? IS NULL OR t.assignee_id=?)
       ORDER BY t.due_date, t.id LIMIT 100`,
    )
    .all(until, scope, scope, picId, picId) as UpcomingTask[];
}

export type MemberProgress = { id: number; name: string; avatar: string | null; done: number; ongoing: number; late: number };

/** Progress per anggota tim: selesai, sedang jalan (belum lewat tenggat), dan terlambat. */
export function teamProgress(conn: DB, scope: string | null, today: string): MemberProgress[] {
  const users = conn
    .prepare("SELECT id, name, avatar FROM users WHERE (? IS NULL OR agency IN (?, 'ALL')) ORDER BY name COLLATE NOCASE")
    .all(scope, scope) as { id: number; name: string; avatar: string | null }[];
  const rows = conn
    .prepare(
      `SELECT t.assignee_id AS id,
              SUM(t.status='selesai') AS done,
              SUM(t.status!='selesai' AND t.due_date IS NOT NULL AND t.due_date < ?) AS late,
              SUM(t.status!='selesai' AND (t.due_date IS NULL OR t.due_date >= ?)) AS ongoing
       FROM tasks t JOIN projects p ON p.id=t.project_id
       WHERE t.assignee_id IS NOT NULL AND ${ACTIVE} AND (? IS NULL OR p.agency=?)
       GROUP BY t.assignee_id`,
    )
    .all(today, today, scope, scope) as { id: number; done: number; late: number; ongoing: number }[];
  const by = new Map(rows.map((r) => [r.id, r]));
  return users.map((u) => {
    const r = by.get(u.id);
    return { id: u.id, name: u.name, avatar: u.avatar, done: r?.done ?? 0, ongoing: r?.ongoing ?? 0, late: r?.late ?? 0 };
  });
}

export type MonthContent = { pid: number; code: string; client: string; publish_date: string; platform: string; idea: string; status: string };

/** Konten yang terbit pada bulan `month` ("YYYY-MM"), semua status kecuali ide. */
export function contentOfMonth(conn: DB, scope: string | null, month: string): MonthContent[] {
  return conn
    .prepare(
      `SELECT p.id AS pid, p.code, c.name AS client, ci.publish_date, ci.platform, ci.idea, ci.status
       FROM content_items ci JOIN projects p ON p.id=ci.project_id JOIN clients c ON c.id=p.client_id
       WHERE substr(ci.publish_date,1,7)=? AND ci.status!='ide' AND ${ACTIVE} AND (? IS NULL OR p.agency=?)
       ORDER BY ci.publish_date, ci.id`,
    )
    .all(month, scope, scope) as MonthContent[];
}

export type ProjectCard = {
  id: number; code: string; agency: string; title: string; status: string; due_date: string | null; client: string; tasks: number; done: number;
};

/** Proyek untuk kartu di HP. `closed` = arsip (selesai atau batal); selain itu semua yang masih terbuka, tenggat terdekat dulu. */
export function projectCards(conn: DB, scope: string | null, closed: boolean): ProjectCard[] {
  return conn
    .prepare(
      `SELECT p.id, p.code, p.agency, p.title, p.status, p.due_date, c.name AS client,
         (SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id) AS tasks,
         (SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id AND t.status='selesai') AS done
       FROM projects p JOIN clients c ON c.id=p.client_id
       WHERE (p.status IN ('selesai','batal')) = ? AND (? IS NULL OR p.agency=?)
       ORDER BY ${closed ? "" : "p.due_date IS NULL, p.due_date, "}p.code DESC LIMIT 300`,
    )
    .all(closed ? 1 : 0, scope, scope) as ProjectCard[];
}

export type MyTask = Omit<UpcomingTask, "due_date"> & { due_date: string | null };

/** Tugas proyek yang belum selesai milik satu orang (halaman Tugas saya). */
export function myOpenTasks(conn: DB, userId: number, scope: string | null): MyTask[] {
  return conn
    .prepare(
      `SELECT t.id, t.title, t.status, t.due_date, p.id AS pid, p.code, p.title AS project, p.agency, c.name AS client, t.assignee_id, NULL AS assignee, NULL AS assignee_avatar
       FROM tasks t JOIN projects p ON p.id=t.project_id JOIN clients c ON c.id=p.client_id
       WHERE t.assignee_id=? AND t.status!='selesai' AND p.status NOT IN ('batal','selesai') AND (? IS NULL OR p.agency=?)
       ORDER BY t.due_date IS NULL, t.due_date, t.id`,
    )
    .all(userId, scope, scope) as MyTask[];
}

/** Senin sampai Minggu yang memuat `today`. */
export function weekOf(today: string): { from: string; to: string } {
  const from = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  return { from, to: addDays(from, 6) };
}

/** Jumlah tanggal per hari dari `from` sampai `to` (inklusif), untuk garis kecil di kartu ringkasan. */
export function perDay(dates: (string | null)[], from: string, to: string): number[] {
  const n = new Map<string, number>();
  for (const d of dates) if (d) n.set(d, (n.get(d) ?? 0) + 1);
  const out: number[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(n.get(d) ?? 0);
  return out;
}

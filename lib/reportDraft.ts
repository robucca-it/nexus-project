import "server-only";
// Menyusun draf laporan bulanan dengan AI: dari kartu "Jalankan" (menimpa draf periode itu) atau langsung saat
// PDF-nya diminta dan laporannya belum ada (lib/clientReport.ts `sendReport`).
import { draftReport } from "./ai.ts";
import { mediaBrand } from "./mediaBrand.ts";
import { CHART_MARK, reportData, reportTasks } from "./clientReport.ts";
import type { Agency } from "./config.ts";
import type { DB } from "./db.ts";
import { clientAccounts, insertNumbers, performanceBlock, socialMonth, strayNumbers } from "./socialInsight.ts";

type Who = { id: number; agency: Agency | "ALL"; role?: "admin" | "staff" };

async function write(conn: DB, u: Who, projectId: number, period: string) {
  const p = conn.prepare("SELECT p.id, p.agency, p.title, p.client_id, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?").get(projectId) as
    { id: number; agency: string; title: string; client_id: number; client: string };
  const now = new Date();
  const tasks = reportTasks(conn, p.id, period);
  const content = conn
    .prepare("SELECT publish_date, platform, idea, status FROM content_items WHERE project_id=? AND substr(publish_date,1,7)=? ORDER BY publish_date")
    .all(p.id, period) as { publish_date: string; platform: string; idea: string; status: string }[];
  const month = p.agency === "NRT" ? socialMonth(conn, clientAccounts(conn, u, p.client_id), period, now) : null;
  const numbers = reportData(conn, u, p, period, now);
  const data = {
    title: p.title, clientName: p.client, period,
    doneTasks: tasks.filter((t) => t.status === "selesai").map((t) => t.title),
    openTasks: tasks.filter((t) => t.status !== "selesai").map((t) => t.title),
    content: content.map((c) => `${c.publish_date} ${c.platform} [${c.status}] ${c.idea}`),
    performance: month && performanceBlock(month),
  };
  // Di luar `data`: angka dari kartu brand tidak ikut dianggap angka laporan oleh strayNumbers.
  const brand = mediaBrand(conn, { id: u.id, agency: u.agency, role: u.role ?? "staff" }, p.id)?.text ?? null;
  const r = await draftReport({ ...data, brand }, u.id);
  return { body: data.performance ? insertNumbers(r.body, CHART_MARK) : r.body, numbers: JSON.stringify(numbers), stray: strayNumbers(r.body, JSON.stringify(data)) };
}

/** Buat atau timpa draf laporan satu periode. */
export async function redraftReport(conn: DB, u: Who, projectId: number, period: string): Promise<{ stray: string[] }> {
  const w = await write(conn, u, projectId, period);
  conn.prepare(
    `INSERT INTO reports (project_id, period, body, data) VALUES (?, ?, ?, ?)
     ON CONFLICT(project_id, period) DO UPDATE SET body=excluded.body, data=excluded.data, created_at=datetime('now')`,
  ).run(projectId, period, w.body, w.numbers);
  return { stray: w.stray };
}

/** Hanya bila belum ada: laporan yang keburu dibuat orang lain selama AI menulis tidak ditimpa. */
export async function draftNewReport(conn: DB, u: Who, projectId: number, period: string): Promise<{ stray: string[] }> {
  const w = await write(conn, u, projectId, period);
  const saved = conn.prepare("INSERT INTO reports (project_id, period, body, data) VALUES (?, ?, ?, ?) ON CONFLICT(project_id, period) DO NOTHING").run(projectId, period, w.body, w.numbers).changes;
  return { stray: saved ? w.stray : [] };
}

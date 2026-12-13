import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { addDays, todayWIB } from "@/lib/util";
import { AgencyTag } from "@/lib/ui/Flash";

// Dashboard sengaja TANPA AI: "apa yang terlambat/menunggu" adalah query pasti,
// lebih cepat, gratis, dan tidak bisa berhalusinasi.
export default async function Dashboard() {
  const user = await requireUser();
  const today = todayWIB();
  const week = addDays(today, 7);
  const conn = db();
  const s = scopeOf(user);

  const overdue = conn
    .prepare(
      `SELECT t.id, t.title, t.due_date, p.id AS pid, p.code, p.agency, u.name AS assignee
       FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN users u ON u.id=t.assignee_id
       WHERE t.status!='selesai' AND t.due_date < ? AND p.status NOT IN ('batal','selesai','ditahan') AND (? IS NULL OR p.agency=?)
       ORDER BY t.due_date LIMIT 50`,
    )
    .all(today, s, s) as { id: number; title: string; due_date: string; pid: number; code: string; agency: string; assignee: string | null }[];
  const mineThisWeek = conn
    .prepare(
      `SELECT COUNT(*) FROM tasks WHERE assignee_id=? AND status!='selesai' AND due_date BETWEEN ? AND ?`,
    )
    .pluck()
    .get(user.id, today, week) as number;
  const waitingDp = conn
    .prepare(
      `SELECT p.id, p.code, p.title, p.agency, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id
       WHERE p.dp_received=0 AND p.status IN ('draf','menunggu_dp','berjalan') AND (? IS NULL OR p.agency=?) ORDER BY p.created_at`,
    )
    .all(s, s) as { id: number; code: string; title: string; agency: string; client: string }[];
  const newLeads = conn
    .prepare("SELECT id, client_name, agency, created_at FROM leads WHERE status='baru' AND (? IS NULL OR agency IS NULL OR agency=?) ORDER BY created_at")
    .all(s, s) as { id: number; client_name: string; agency: string | null; created_at: string }[];
  const contentReview = conn
    .prepare(
      `SELECT ci.publish_date, ci.idea, p.id AS pid, p.code FROM content_items ci JOIN projects p ON p.id=ci.project_id
       WHERE ci.status IN ('draf','review_klien','revisi') AND ci.publish_date BETWEEN ? AND ? AND (? IS NULL OR p.agency=?) ORDER BY ci.publish_date LIMIT 30`,
    )
    .all(today, week, s, s) as { publish_date: string; idea: string; pid: number; code: string }[];

  return (
    <>
      <h1>Dashboard · {today}</h1>
      <div className="grid3">
        <div className="panel"><div className="muted">Tugas terlambat</div><div className="stat overdue">{overdue.length}</div></div>
        <div className="panel"><div className="muted">Tugas saya 7 hari ke depan</div><div className="stat">{mineThisWeek}</div></div>
        <div className="panel"><div className="muted">Proyek belum DP</div><div className="stat">{waitingDp.length}</div></div>
      </div>

      <div className="panel">
        <h2>Tugas terlambat</h2>
        {overdue.length === 0 ? <p className="muted">Tidak ada.</p> : (
          <table>
            <thead><tr><th>Tenggat</th><th>Proyek</th><th>Tugas</th><th>PIC</th></tr></thead>
            <tbody>
              {overdue.map((t) => (
                <tr key={t.id}>
                  <td className="overdue">{t.due_date}</td>
                  <td><AgencyTag agency={t.agency} /> <Link href={`/projects/${t.pid}`}>{t.code}</Link></td>
                  <td>{t.title}</td>
                  <td>{t.assignee ?? <span className="muted">belum ada</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="grid2">
        <div className="panel">
          <h2>Proyek belum DP</h2>
          {waitingDp.length === 0 ? <p className="muted">Tidak ada.</p> : (
            <ul>{waitingDp.map((p) => (
              <li key={p.id}><AgencyTag agency={p.agency} /> <Link href={`/projects/${p.id}`}>{p.code}</Link> {p.client}: {p.title}</li>
            ))}</ul>
          )}
        </div>
        <div className="panel">
          <h2>Lead baru belum ditindaklanjuti</h2>
          {newLeads.length === 0 ? <p className="muted">Tidak ada.</p> : (
            <ul>{newLeads.map((l) => (
              <li key={l.id}><AgencyTag agency={l.agency} /> <Link href={`/leads/${l.id}`}>{l.client_name}</Link> <span className="muted">{l.created_at.slice(0, 10)}</span></li>
            ))}</ul>
          )}
        </div>
      </div>

      <div className="panel">
        <h2>Konten 7 hari ke depan yang belum disetujui</h2>
        {contentReview.length === 0 ? <p className="muted">Tidak ada.</p> : (
          <ul>{contentReview.map((c, i) => (
            <li key={i}>{c.publish_date} · <Link href={`/projects/${c.pid}/konten?m=${c.publish_date.slice(0, 7)}`}>{c.code}</Link> · {c.idea}</li>
          ))}</ul>
        )}
      </div>
    </>
  );
}

import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { TASK_STATUSES } from "@/lib/config";
import { todayWIB } from "@/lib/util";
import { AgencyTag } from "@/lib/ui/Flash";
import { updateTask } from "../actions";

export default async function MyTasks() {
  const user = await requireUser();
  const today = todayWIB();
  const tasks = db()
    .prepare(
      `SELECT t.id, t.title, t.status, t.due_date, t.assignee_id, p.id AS pid, p.code, p.agency
       FROM tasks t JOIN projects p ON p.id=t.project_id
       WHERE t.assignee_id=? AND t.status!='selesai' AND p.status NOT IN ('batal','selesai') AND (? IS NULL OR p.agency=?)
       ORDER BY t.due_date IS NULL, t.due_date`,
    )
    .all(user.id, scopeOf(user), scopeOf(user)) as { id: number; title: string; status: string; due_date: string | null; assignee_id: number; pid: number; code: string; agency: string }[];
  return (
    <>
      <h1>Tugas saya</h1>
      <div className="panel">
        <table>
          <thead><tr><th>Tenggat</th><th>Proyek</th><th>Tugas</th><th>Status</th></tr></thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id}>
                <td className={t.due_date && t.due_date < today ? "overdue" : undefined}>{t.due_date ?? "-"}</td>
                <td><AgencyTag agency={t.agency} /> <Link href={`/projects/${t.pid}`}>{t.code}</Link></td>
                <td>{t.title}</td>
                <td>
                  <form action={updateTask} className="row">
                    <input type="hidden" name="id" value={t.id} />
                    <input type="hidden" name="assignee_id" value={t.assignee_id} />
                    <input type="hidden" name="due_date" value={t.due_date ?? ""} />
                    <select name="status" defaultValue={t.status} style={{ width: 130 }}>
                      {Object.entries(TASK_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                    <button className="small ghost">Simpan</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {tasks.length === 0 && <p className="muted">Tidak ada tugas terbuka.</p>}
      </div>
    </>
  );
}

import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { TASK_STATUSES } from "@/lib/config";
import { fmtDate, todayWIB } from "@/lib/util";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { updateTask } from "../actions";

export default async function MyTasks({ searchParams }: { searchParams: SearchParams }) {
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
  const late = tasks.filter((t) => t.due_date && t.due_date < today).length;
  return (
    <>
      <PageHeader title="Tugas saya" icon="tasks" color="#28a745" sub={tasks.length ? `${tasks.length} tugas terbuka${late ? `, ${late} terlambat` : ""}` : undefined} />
      <Flash searchParams={searchParams} />
      <div className="panel">
        {tasks.length === 0 ? <Empty title="Semua tugas selesai">Tugas yang ditugaskan kepada Anda muncul di sini.</Empty> : (
          <table className="rt">
            <thead><tr><th>Tenggat</th><th>Tugas</th><th>Proyek</th><th>Status</th></tr></thead>
            <tbody>
              {tasks.map((t) => {
                const over = !!t.due_date && t.due_date < today;
                return (
                  <tr key={t.id}>
                    <td data-l="Tenggat" className={`num${over ? " overdue" : ""}`}>{fmtDate(t.due_date)}{over ? " · terlambat" : ""}</td>
                    <td className="pri">{t.title}</td>
                    <td data-l="Proyek"><span className="row" style={{ gap: 8 }}><AgencyTag agency={t.agency} /> <Link href={`/projects/${t.pid}`}>{t.code}</Link></span></td>
                    <td>
                      <form action={updateTask} key={t.status} className="row" style={{ flexWrap: "nowrap" }}>
                        <input type="hidden" name="id" value={t.id} />
                        <input type="hidden" name="assignee_id" value={t.assignee_id} />
                        <input type="hidden" name="due_date" value={t.due_date ?? ""} />
                        <select name="status" defaultValue={t.status} aria-label={`Status: ${t.title}`} style={{ minWidth: 130 }}>
                          {Object.entries(TASK_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                        </select>
                        <Submit className="small ghost" pendingText="Menyimpan">Simpan</Submit>
                      </form>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

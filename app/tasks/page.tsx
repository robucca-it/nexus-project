import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { TASK_STATUSES } from "@/lib/config";
import { fmtDate, todayWIB } from "@/lib/util";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { Icon } from "@/lib/ui/Icon";
import { listTodos } from "@/lib/todos";
import { updateTask } from "../actions";
import { addTodoAction, deleteTodoAction, toggleTodoAction } from "./actions";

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
  const todos = listTodos(db(), user.id);
  const late = tasks.filter((t) => t.due_date && t.due_date < today).length + todos.open.filter((t) => t.due_date && t.due_date < today).length;
  const openCount = tasks.length + todos.open.length;
  return (
    <>
      <PageHeader title="Tugas saya" icon="tasks" color="#28a745" sub={openCount ? `${tasks.length} tugas proyek, ${todos.open.length} to-do pribadi${late ? `, ${late} terlambat` : ""}` : undefined}>
        <Link className="btn ghost small" href="/kalender?saya=1">Lihat di kalender<Icon name="chevron" /></Link>
      </PageHeader>
      <Flash searchParams={searchParams} />
      <div className="panel">
        <div className="ph2"><h2>Tugas proyek</h2></div>
        {tasks.length === 0 ? <Empty title="Tidak ada tugas proyek terbuka">Tugas proyek yang ditugaskan kepada Anda muncul di sini.</Empty> : (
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

      <div className="panel" id="todo">
        <div className="ph2"><h2>To-do pribadi</h2><span className="muted">Hanya Anda yang melihat daftar ini.</span></div>
        <form action={addTodoAction} className="todo-add">
          <label className="sr" htmlFor="todo-title">To-do baru</label>
          <input id="todo-title" name="title" required maxLength={300} placeholder="Mis. telepon vendor kaca, kirim invoice" autoComplete="off" />
          <label className="sr" htmlFor="todo-due">Tanggal (opsional)</label>
          <input id="todo-due" name="due_date" type="date" />
          <Submit className="small" pendingText="Menambah"><Icon name="plus" />Tambah</Submit>
        </form>
        {todos.open.length === 0 && todos.done.length === 0 ? <Empty title="Belum ada to-do">Catat hal kecil di luar tugas proyek, dengan atau tanpa tanggal.</Empty> : (
          <ul className="todos">
            {[...todos.open, ...todos.done].map((t) => {
              const done = t.done_at !== null;
              const over = !done && !!t.due_date && t.due_date < today;
              return (
                <li key={t.id} className={done ? "done" : undefined}>
                  <form action={toggleTodoAction}>
                    <input type="hidden" name="id" value={t.id} />
                    <button className="check" role="checkbox" aria-checked={done} aria-label={done ? `Batalkan selesai: ${t.title}` : `Tandai selesai: ${t.title}`}>{done && <Icon name="check" />}</button>
                  </form>
                  <span className="t">{t.title}</span>
                  {t.due_date && <span className={`num${over ? " overdue" : " muted"}`}>{fmtDate(t.due_date)}{over ? " · terlambat" : ""}</span>}
                  <form action={deleteTodoAction}>
                    <input type="hidden" name="id" value={t.id} />
                    <Submit className="ib danger" confirmText={`Hapus to-do "${t.title}"?`} pendingText=""><Icon name="trash" /><span className="sr">Hapus: {t.title}</span></Submit>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}

import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { TASK_STATUSES } from "@/lib/config";
import { isIsoDate, todayWIB } from "@/lib/util";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { Icon } from "@/lib/ui/Icon";
import { listTodos } from "@/lib/todos";
import { updateTask } from "../actions";
import { addTodoAction, deleteTodoAction, toggleTodoAction } from "./actions";
import { getT } from "@/lib/i18nServer";
import { plural } from "@/lib/i18n";

export default async function MyTasks({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const today = todayWIB();
  const { tgl } = await searchParams; // tanggal yang dibawa tombol + di kalender
  const due = typeof tgl === "string" && isIsoDate(tgl) ? tgl : undefined;
  const tasks = db()
    .prepare(
      `SELECT t.id, t.title, t.status, t.due_date, t.assignee_id, p.id AS pid, p.code, p.agency
       FROM tasks t JOIN projects p ON p.id=t.project_id
       WHERE t.assignee_id=? AND t.status!='selesai' AND p.status NOT IN ('batal','selesai') AND (? IS NULL OR p.agency=?)
       ORDER BY t.due_date IS NULL, t.due_date`,
    )
    .all(user.id, scopeOf(user), scopeOf(user)) as { id: number; title: string; status: string; due_date: string | null; assignee_id: number; pid: number; code: string; agency: string }[];
  const todos = listTodos(db(), user.id);
  const late = tasks.filter((item) => item.due_date && item.due_date < today).length + todos.open.filter((item) => item.due_date && item.due_date < today).length;
  const openCount = tasks.length + todos.open.length;
  return (
    <>
      <PageHeader title={t("Tugas saya", "My tasks")} icon="tasks" color="#28a745" sub={openCount ? t(`${tasks.length} tugas proyek, ${todos.open.length} tugas pribadi${late ? `, ${late} terlambat` : ""}`, `${tasks.length} ${plural(tasks.length, "project task")}, ${todos.open.length} ${plural(todos.open.length, "personal task")}${late ? `, ${late} overdue` : ""}`) : undefined}>
        <Link className="btn ghost small" href="/kalender?saya=1">{t("Kalender", "Calendar")}<Icon name="chevron" /></Link>
      </PageHeader>
      <Flash searchParams={searchParams} />
      <div className="panel">
        <div className="ph2"><h2>{t("Tugas proyek", "Project tasks")}</h2></div>
        {tasks.length === 0 ? <Empty title={t("Tidak ada tugas terbuka", "No open tasks")} /> : (
          <table className="rt">
            <thead><tr><th>{t("Tenggat", "Due date")}</th><th>{t("Tugas", "Task")}</th><th>{t("Proyek", "Project")}</th><th>Status</th></tr></thead>
            <tbody>
              {tasks.map((item) => {
                const over = !!item.due_date && item.due_date < today;
                return (
                  <tr key={item.id}>
                    <td data-l={t("Tenggat", "Due date")} className={`num${over ? " overdue" : ""}`}>{t.date(item.due_date)}{over ? t(" · terlambat", " · overdue") : ""}</td>
                    <td className="pri">{item.title}</td>
                    <td data-l={t("Proyek", "Project")} className="nl"><span className="row" style={{ gap: 8 }}><AgencyTag agency={item.agency} /> <Link href={`/projects/${item.pid}`}>{item.code}</Link></span></td>
                    <td>
                      <form action={updateTask} key={item.status} className="row" style={{ flexWrap: "nowrap" }}>
                        <input type="hidden" name="id" value={item.id} />
                        <input type="hidden" name="assignee_id" value={item.assignee_id} />
                        <input type="hidden" name="due_date" value={item.due_date ?? ""} />
                        <select name="status" defaultValue={item.status} aria-label={`Status: ${item.title}`} style={{ minWidth: 130 }}>
                          {Object.entries(TASK_STATUSES).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}
                        </select>
                        <Submit className="small ghost" pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit>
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
        <div className="ph2"><h2>{t("Tugas pribadi", "Personal tasks")}</h2><span className="muted">{t("Hanya terlihat oleh Anda", "Visible only to you")}</span></div>
        <form action={addTodoAction} className="todo-add">
          <label className="sr" htmlFor="todo-title">{t("Tugas pribadi baru", "New personal task")}</label>
          <input id="todo-title" name="title" required maxLength={300} placeholder={t("Contoh: hubungi vendor kaca", "Example: call the glass vendor")} autoComplete="off" />
          <label className="sr" htmlFor="todo-due">{t("Tanggal (opsional)", "Date (optional)")}</label>
          <input id="todo-due" name="due_date" type="date" key={due} defaultValue={due} />
          <Submit className="small" pendingText={t("Menambah…", "Adding…")}><Icon name="plus" />{t("Tambah", "Add")}</Submit>
        </form>
        {todos.open.length === 0 && todos.done.length === 0 ? <Empty title={t("Belum ada tugas pribadi", "No personal tasks yet")} /> : (
          <ul className="todos">
            {[...todos.open, ...todos.done].map((item) => {
              const done = item.done_at !== null;
              const over = !done && !!item.due_date && item.due_date < today;
              return (
                <li key={item.id} className={done ? "done" : undefined}>
                  <form action={toggleTodoAction}>
                    <input type="hidden" name="id" value={item.id} />
                    <button className="check" role="checkbox" aria-checked={done} aria-label={done ? t(`Tandai belum selesai: ${item.title}`, `Mark as not done: ${item.title}`) : t(`Tandai selesai: ${item.title}`, `Mark as done: ${item.title}`)}>{done && <Icon name="check" />}</button>
                  </form>
                  <span className="t">{item.title}</span>
                  {item.due_date && <span className={`num${over ? " overdue" : " muted"}`}>{t.date(item.due_date)}{over ? t(" · terlambat", " · overdue") : ""}</span>}
                  <form action={deleteTodoAction}>
                    <input type="hidden" name="id" value={item.id} />
                    <Submit className="ib danger" confirmText={t(`Hapus tugas pribadi "${item.title}"?`, `Delete personal task "${item.title}"?`)} pendingText=""><Icon name="trash" /><span className="sr">{t("Hapus: ", "Delete: ")}{item.title}</span></Submit>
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

import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { got, must, supabase } from "@/lib/supabase/server";
import { TASK_STATUSES } from "@/lib/config";
import { todayWIB } from "@/lib/util";
import { AgencyTag } from "@/lib/ui/Flash";
import { updateTask } from "../actions";

export default async function MyTasks() {
  const user = await requireUser();
  const today = todayWIB();
  const tasks = got(
    await (await supabase())
      .from("task_overview")
      .select("id, title, status, due_date, assignee_id, project_id, code, agency")
      .eq("assignee_id", user.id)
      .neq("status", "selesai")
      .not("project_status", "in", "(batal,selesai)")
      .order("due_date", { ascending: true, nullsFirst: false }),
  ) as { id: number; title: string; status: string; due_date: string | null; assignee_id: string; project_id: number; code: string; agency: string }[];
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
                <td><AgencyTag agency={t.agency} /> <Link href={`/projects/${t.project_id}`}>{t.code}</Link></td>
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

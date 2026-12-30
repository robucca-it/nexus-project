"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import type { MyTask } from "@/lib/dashboard";
import { TASK_STATUSES } from "@/lib/config";
import { avatarUrl } from "@/lib/avatars";
import { Avatar } from "@/lib/ui/Avatar";
import { Icon } from "@/lib/ui/Icon";
import { Empty } from "@/lib/ui/Page";
import { useT } from "@/lib/ui/Lang";
import { setTaskStatus } from "./actions";
import { Toast } from "@/lib/ui/Toast";

type Mark = { task: MyTask; status: string };

const byDue = (a: MyTask, b: MyTask) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") || a.id - b.id;
/** Di HP daftar panjang dipotong sampai "Tampilkan semua" disentuh (lihat ul.due.cut). */
const CUT = 5;

// Tenggat sebagai to-do list. Tugas yang baru dicentang hilang dari `tasks` begitu server menjawab, jadi
// salinannya disimpan di sini supaya tetap di tempatnya dan salah centang bisa dibatalkan ke status semula.
// `statuses`: tampilkan pilihan status per tugas yang langsung tersimpan saat diganti (halaman Tugas saya di HP).
export function DueList({ tasks, today, empty, statuses, cut }: { tasks: MyTask[]; today: string; empty: string; statuses?: boolean; cut?: boolean }) {
  const t = useT();
  const [marks, setMarks] = useState<ReadonlyMap<number, Mark>>(new Map());
  const [error, setError] = useState("");
  const [all, setAll] = useState(false);
  const [, start] = useTransition();
  const open = new Set(tasks.map((it) => it.id));
  const rows = [...tasks, ...[...marks.values()].map((it) => it.task).filter((it) => !open.has(it.id))].sort(byDue);
  const statusOf = (task: MyTask) => marks.get(task.id)?.status ?? task.status;

  const save = (task: MyTask, status: string) => {
    const before = statusOf(task);
    const mark = (v: string) => setMarks((m) => new Map(m).set(task.id, { task, status: v }));
    setError("");
    mark(status);
    start(async () => {
      let ok = false;
      try {
        ok = await setTaskStatus(task.id, status);
      } catch (e) {
        unstable_rethrow(e); // sesi habis: biarkan Next membuka halaman login
      }
      if (ok) return;
      mark(before);
      setError(t("Perubahan gagal disimpan. Coba lagi.", "The change could not be saved. Try again."));
    });
  };

  if (rows.length === 0) return <Empty title={empty} />;
  const short = cut && !all && rows.length > CUT;
  return (
    <>
      {error && <Toast onClose={() => setError("")}>{error}</Toast>}
      <ul className={short ? "due cut" : "due"}>
        {rows.map((it) => {
          const status = statusOf(it);
          const done = status === "selesai";
          const late = !done && !!it.due_date && it.due_date < today;
          return (
            <li key={it.id} className={done ? "done" : undefined}>
              <button type="button" className="check" role="checkbox" aria-checked={done} aria-label={t(`Selesai: ${it.title}`, `Completed: ${it.title}`)}
                onClick={() => save(it, done ? (it.status === "selesai" ? "todo" : it.status) : "selesai")}>{done && <Icon name="check" />}</button>
              <Link href={`/projects/${it.pid}`} title={it.title}>
                <span className="c">{it.client}</span>
                <b>{it.title}</b>
                <span className={`num${late ? " overdue" : ""}`}>{it.due_date ? t.date(it.due_date) : t("Tanpa tenggat", "No due date")}{late ? t(" · terlambat", " · overdue") : ""}</span>
              </Link>
              {it.assignee && <span title={it.assignee}><Avatar name={it.assignee} photo={avatarUrl(it.assignee_id, it.assignee_avatar)} /><span className="sr">{t("PIC", "Assignee")}: {it.assignee}</span></span>}
              {statuses && (
                <select className="due-st" value={status} aria-label={`Status: ${it.title}`} onChange={(e) => save(it, e.target.value)}>
                  {Object.entries(TASK_STATUSES).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}
                </select>
              )}
            </li>
          );
        })}
      </ul>
      {short && <button type="button" className="ghost due-more m-only" onClick={() => setAll(true)}>{t(`Tampilkan semua (${rows.length})`, `Show all (${rows.length})`)}</button>}
    </>
  );
}

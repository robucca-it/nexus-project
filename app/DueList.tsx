"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import type { UpcomingTask } from "@/lib/dashboard";
import { avatarUrl } from "@/lib/avatars";
import { Avatar } from "@/lib/ui/Avatar";
import { Icon } from "@/lib/ui/Icon";
import { Empty } from "@/lib/ui/Page";
import { useT } from "@/lib/ui/Lang";
import { setTaskStatus } from "./actions";

type Mark = { task: UpcomingTask; done: boolean };

const byDue = (a: UpcomingTask, b: UpcomingTask) => a.due_date.localeCompare(b.due_date) || a.id - b.id;

// Tenggat sebagai to-do list. Tugas yang baru dicentang hilang dari `tasks` begitu server menjawab, jadi
// salinannya disimpan di sini supaya tetap di tempatnya dan salah centang bisa dibatalkan ke status semula.
export function DueList({ tasks, today, empty }: { tasks: UpcomingTask[]; today: string; empty: string }) {
  const t = useT();
  const [marks, setMarks] = useState<ReadonlyMap<number, Mark>>(new Map());
  const [error, setError] = useState("");
  const [, start] = useTransition();
  const open = new Set(tasks.map((it) => it.id));
  const rows = [...tasks, ...[...marks.values()].map((it) => it.task).filter((it) => !open.has(it.id))].sort(byDue);

  const toggle = (task: UpcomingTask) => {
    const done = !marks.get(task.id)?.done;
    const mark = (v: boolean) => setMarks((m) => new Map(m).set(task.id, { task, done: v }));
    setError("");
    mark(done);
    start(async () => {
      let ok = false;
      try {
        ok = await setTaskStatus(task.id, done ? "selesai" : task.status);
      } catch (e) {
        unstable_rethrow(e); // sesi habis: biarkan Next membuka halaman login
      }
      if (ok) return;
      mark(!done);
      setError(t("Perubahan gagal disimpan. Coba lagi.", "The change could not be saved. Try again."));
    });
  };

  if (rows.length === 0) return <Empty title={empty} />;
  return (
    <>
      {error && <div className="alert err" role="alert">{error}</div>}
      <ul className="due">
        {rows.map((it) => {
          const done = marks.get(it.id)?.done ?? false;
          const late = !done && it.due_date < today;
          return (
            <li key={it.id} className={done ? "done" : undefined}>
              <button type="button" className="check" role="checkbox" aria-checked={done} aria-label={t(`Selesai: ${it.title}`, `Completed: ${it.title}`)} onClick={() => toggle(it)}>{done && <Icon name="check" />}</button>
              <Link href={`/projects/${it.pid}`} title={it.title}>
                <span className="c">{it.client}</span>
                <b>{it.title}</b>
                <span className={`num${late ? " overdue" : ""}`}>{t.date(it.due_date)}{late ? t(" · terlambat", " · overdue") : ""}</span>
              </Link>
              {it.assignee && <span title={it.assignee}><Avatar name={it.assignee} photo={avatarUrl(it.assignee_id, it.assignee_avatar)} /><span className="sr">{t("PIC", "Assignee")}: {it.assignee}</span></span>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

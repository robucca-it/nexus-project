import Link from "next/link";
import type { ProjectCard } from "../dashboard";
import type { T } from "../i18n";
import { PROJECT_STATUSES, isKey } from "../config";
import { CardMenu } from "./CardMenu";
import { Icon } from "./Icon";
import { Empty, StatusTag } from "./Page";

// Daftar proyek di HP: kartu dengan tanggal, menu titik tiga, dan jumlah tugas. Dipakai Dashboard dan halaman Proyek.
export function ProjectCards({ t, rows, today, mayDelete, empty }: { t: T; rows: ProjectCard[]; today: string; mayDelete: boolean; empty: string }) {
  if (rows.length === 0) return <div className="panel"><Empty title={empty} /></div>;
  return (
    <ul className="pcards">
      {rows.map((p) => {
        const late = p.status !== "selesai" && p.status !== "batal" && !!p.due_date && p.due_date < today;
        return (
          <li key={p.id} className="pcard">
            <div className="pcard-h">
              <span className={`pcard-d${late ? " late" : ""}`}><Icon name="calendar" />{p.due_date ? t.date(p.due_date, p.due_date.slice(0, 4) !== today.slice(0, 4)) : t("Tanpa tenggat", "No due date")}{late && <span className="sr">{t(", terlambat", ", overdue")}</span>}</span>
              <StatusTag status={p.status} label={t(isKey(PROJECT_STATUSES, p.status) ? PROJECT_STATUSES[p.status] : p.status)} />
              <CardMenu id={p.id} title={p.title} mayDelete={mayDelete} />
            </div>
            <Link className="pcard-t" href={`/projects/${p.id}`}>{p.title}</Link>
            <p className="pcard-c">{p.client} · <span className="num">{p.code}</span></p>
            <p className="pcard-n"><span>{t("Tugas", "Tasks")}: {p.tasks}</span><span className="ok">{t("Selesai", "Completed")}: {p.done}</span></p>
          </li>
        );
      })}
    </ul>
  );
}

export function ProjectTabs({ t, closed, open, archived, href }: { t: T; closed: boolean; open: number; archived: number; href: (closed: boolean) => string }) {
  return (
    <nav className="seg" aria-label={t("Saring proyek", "Filter projects")}>
      <Link href={href(false)} scroll={false} replace aria-current={closed ? undefined : "page"}>{t("Aktif", "Active")} ({open})</Link>
      <Link href={href(true)} scroll={false} replace aria-current={closed ? "page" : undefined}>{t("Arsip", "Closed")} ({archived})</Link>
    </nav>
  );
}

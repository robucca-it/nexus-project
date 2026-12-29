import Link from "next/link";
import type { ProjectCard } from "../dashboard";
import type { T } from "../i18n";
import { CardMenu } from "./CardMenu";
import { Empty } from "./Page";

// Daftar proyek di HP: kartu dengan menu titik tiga dan jumlah tugas. Dipakai Dashboard dan halaman Proyek.
export function ProjectCards({ t, rows, mayDelete, empty }: { t: T; rows: ProjectCard[]; mayDelete: boolean; empty: string }) {
  if (rows.length === 0) return <div className="panel"><Empty title={empty} /></div>;
  return (
    <ul className="pcards">
      {rows.map((p) => (
        <li key={p.id} className="pcard">
          <div className="pcard-h">
            <Link className="pcard-t" href={`/projects/${p.id}`}>{p.title}</Link>
            <CardMenu id={p.id} title={p.title} mayDelete={mayDelete} />
          </div>
          <p className="pcard-c">{p.client}</p>
          <p className="pcard-n"><span>{t("Tugas", "Tasks")}: {p.tasks}</span><span className="ok">{t("Selesai", "Completed")}: {p.done}</span></p>
        </li>
      ))}
    </ul>
  );
}

export function ProjectTabs({ t, closed, open, archived, href }: { t: T; closed: boolean; open: number; archived: number; href: (closed: boolean) => string }) {
  return (
    <nav className="seg" aria-label={t("Saring proyek", "Filter projects")}>
      <Link href={href(false)} scroll={false} replace aria-current={closed ? undefined : "page"}>{t("Aktif", "Active")} ({open})</Link>
      <Link href={href(true)} scroll={false} replace aria-current={closed ? "page" : undefined}>{t("Arsip", "Archived")} ({archived})</Link>
    </nav>
  );
}

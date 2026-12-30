import Link from "next/link";
import type { ProjectCard } from "../dashboard";
import type { T } from "../i18n";
import { CardMenu } from "./CardMenu";
import { Empty } from "./Page";

/** `archived`: sisa dari fitur arsip yang sudah dihapus. */
export type ProjectRow = ProjectCard & { archived?: boolean };

// Daftar proyek di HP: kartu dengan menu titik tiga dan jumlah tugas. Dipakai Dashboard dan halaman Proyek.
export function ProjectCards({ t, rows, mayDelete, empty }: { t: T; rows: ProjectRow[]; mayDelete: boolean; empty: string }) {
  if (rows.length === 0) return <div className="panel"><Empty title={empty} /></div>;
  return (
    <ul className="pcards">
      {rows.map((p) => (
        <li key={p.id} className="pcard">
          <div className="pcard-h">
            <Link className="pcard-t" href={`/projects/${p.id}`}>{p.title}</Link>
            <CardMenu id={p.id} title={p.title} mayDelete={mayDelete} />
          </div>
          <p className="pcard-c">{p.client}{p.archived && t(" · Diarsipkan", " · Archived")}</p>
          <p className="pcard-n"><span>{t("Tugas", "Tasks")}: {p.tasks}</span><span className="ok">{t("Selesai", "Completed")}: {p.done}</span></p>
        </li>
      ))}
    </ul>
  );
}

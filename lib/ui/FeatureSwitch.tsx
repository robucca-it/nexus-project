import { Fragment } from "react";
import Link from "next/link";
import { db } from "../db";
import { currentUser } from "../auth";
import { canAccess } from "../access";
import { AGENCIES, AGENCY_CODES, isKey } from "../config";
import { findFeature } from "../features";
import { projectLabel } from "../projectNames";
import { switchableProjects } from "../workspace";
import { ProjectSelect, type ProjectOption } from "./ProjectSelect";
import { getT } from "../i18nServer";

/**
 * Pilihan proyek untuk halaman fitur (server). Ruang umum selalu bisa dipilih: bila belum ada,
 * pilihan "umum" membuatnya lewat halaman /fitur. Fitur bersama (mis. Generate) untuk admin
 * menampilkan proyek dua divisi, dikelompokkan per divisi.
 */
async function projectOptions(agency: string, slug: string): Promise<(ProjectOption & { title: string; sub: string })[]> {
  const t = await getT();
  if (!isKey(AGENCIES, agency)) return [];
  const user = await currentUser();
  const divisions = user ? AGENCY_CODES.filter((a) => a === agency || (canAccess(user, a) && findFeature(a, slug))) : [agency];
  const grouped = divisions.length > 1;
  return divisions.flatMap((a) => {
    const base = `/fitur/${a}/${slug}`;
    const group = grouped ? AGENCIES[a] : undefined;
    const list = switchableProjects(db(), a);
    const general = t("ruang umum", "general workspace");
    const opts = list.map((p) => ({
      value: `${a}:${p.id}`, href: `${base}?p=${p.id}`, group, title: p.title, sub: p.general ? general : p.client,
      label: p.general ? `${p.title} (${general})` : projectLabel(p),
    }));
    const title = t(`Umum ${AGENCIES[a]}`, `${AGENCIES[a]} General`);
    if (!list.some((p) => p.general)) opts.unshift({ value: `${a}:umum`, href: `${base}?p=umum`, group, title, sub: general, label: `${title} (${general})` });
    return opts;
  });
}

type Props = { agency: string; slug: string; projectId: number };

/** Pemilih proyek di kepala halaman. */
export async function FeatureSwitch({ agency, slug, projectId }: Props) {
  const options = await projectOptions(agency, slug);
  return options.length ? <ProjectSelect current={`${agency}:${projectId}`} options={options} /> : null;
}

/** Daftar proyek untuk tombol judul ruang (ChatRoom). Tanpa prefetch: membuka /fitur mengingat pilihan dan bisa membuat ruang umum. */
export async function ProjectRooms({ agency, slug, projectId }: Props) {
  const options = await projectOptions(agency, slug);
  return [...new Set(options.map((o) => o.group))].map((g) => (
    <Fragment key={g ?? "-"}>
      {g && <h2>{g}</h2>}
      <ul>
        {options.filter((o) => o.group === g).map((o) => (
          <li key={o.value}>
            <Link href={o.href} prefetch={false} aria-current={o.value === `${agency}:${projectId}` ? "page" : undefined}><b>{o.title}</b><span className="muted">{o.sub}</span></Link>
          </li>
        ))}
      </ul>
    </Fragment>
  ));
}

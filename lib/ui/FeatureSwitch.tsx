import { db } from "../db";
import { currentUser } from "../auth";
import { canAccess } from "../access";
import { AGENCIES, AGENCY_CODES, isKey } from "../config";
import { findFeature } from "../features";
import { switchableProjects } from "../workspace";
import { ProjectSelect, type ProjectOption } from "./ProjectSelect";
import { getT } from "../i18nServer";

/**
 * Pemilih proyek untuk halaman fitur (server). Ruang umum selalu bisa dipilih: bila belum ada,
 * pilihan "umum" membuatnya lewat halaman /fitur. Fitur bersama (mis. Generate) untuk admin
 * menampilkan proyek dua divisi, dikelompokkan per divisi.
 */
export async function FeatureSwitch({ agency, slug, projectId, icon }: { agency: string; slug: string; projectId: number; icon?: boolean }) {
  const t = await getT();
  if (!isKey(AGENCIES, agency)) return null;
  const user = await currentUser();
  const divisions = user ? AGENCY_CODES.filter((a) => a === agency || (canAccess(user, a) && findFeature(a, slug))) : [agency];
  const grouped = divisions.length > 1;
  const options: ProjectOption[] = divisions.flatMap((a) => {
    const base = `/fitur/${a}/${slug}`;
    const group = grouped ? AGENCIES[a] : undefined;
    const list = switchableProjects(db(), a);
    const opts: ProjectOption[] = list.map((p) => ({
      value: `${a}:${p.id}`, href: `${base}?p=${p.id}`, group,
      label: p.general ? t(`${p.title} (ruang umum)`, `${p.title} (general workspace)`) : `${p.title} · ${p.code}`,
    }));
    if (!list.some((p) => p.general)) opts.unshift({ value: `${a}:umum`, href: `${base}?p=umum`, group, label: t(`Umum ${AGENCIES[a]} (ruang umum)`, `${AGENCIES[a]} General (general workspace)`) });
    return opts;
  });
  return <ProjectSelect current={`${agency}:${projectId}`} options={options} icon={icon} />;
}

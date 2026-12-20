import { db } from "../db";
import { isKey, AGENCIES } from "../config";
import { switchableProjects } from "../workspace";
import { ProjectSelect } from "./ProjectSelect";

/**
 * Pemilih proyek untuk halaman fitur (server). Ruang umum selalu bisa dipilih: bila belum ada,
 * pilihan "umum" membuatnya lewat halaman /fitur.
 */
export function FeatureSwitch({ agency, slug, projectId }: { agency: string; slug: string; projectId: number }) {
  if (!isKey(AGENCIES, agency)) return null;
  const list = switchableProjects(db(), agency);
  const options = list.map((p) => ({ value: String(p.id), label: p.general ? `${p.title} (ruang umum)` : `${p.title} · ${p.code}` }));
  if (!list.some((p) => p.general)) options.unshift({ value: "umum", label: `Umum ${AGENCIES[agency]} (ruang umum)` });
  return <ProjectSelect base={`/fitur/${agency}/${slug}`} current={projectId} options={options} />;
}

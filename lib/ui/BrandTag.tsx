import Link from "next/link";
import { projectBrand, type Actor } from "../brands";
import { db } from "../db";
import { getT } from "../i18nServer";

/**
 * Brand proyek ini di halaman fitur. Tanpa brand, tautannya ke halaman proyek untuk memilihnya.
 * pill = label di pojok kartu untuk halaman ruang, yang kepala halamannya disembunyikan.
 */
export async function BrandTag({ user, projectId, pill = false }: { user: Actor; projectId: number; pill?: boolean }) {
  const t = await getT();
  const b = projectBrand(db(), user, projectId);
  const cls = pill ? "tag room-brand" : undefined;
  if (!b) return <Link className={cls} href={`/projects/${projectId}`}>{t("Belum ada brand", "No brand yet")}</Link>;
  return <Link className={cls} href={`/brands/${b.id}`}>Brand {b.name}{b.archived ? t(" (diarsipkan)", " (archived)") : ""}</Link>;
}

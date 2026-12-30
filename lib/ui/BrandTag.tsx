import Link from "next/link";
import { projectBrand, type Actor } from "../brands";
import { db } from "../db";
import { getT } from "../i18nServer";

/**
 * Brand proyek ini di halaman fitur. Tanpa brand, tautannya ke halaman proyek untuk memilihnya.
 */
export async function BrandTag({ user, projectId }: { user: Actor; projectId: number }) {
  const t = await getT();
  const b = projectBrand(db(), user, projectId);
  if (!b) return <Link href={`/projects/${projectId}`}>{t("Belum ada brand", "No brand yet")}</Link>;
  return <Link href={`/brands/${b.id}`}>Brand {b.name}{b.archived ? t(" (diarsipkan)", " (archived)") : b.verified === 0 ? t(" (belum ada isi)", " (no content yet)") : ""}</Link>;
}

import Link from "next/link";
import { projectBrand, type Actor } from "../brands";
import { db } from "../db";

/**
 * Brand proyek ini di halaman fitur. Tanpa brand, tautannya ke halaman proyek untuk memilihnya.
 * pill = label di pojok kartu untuk halaman ruang, yang kepala halamannya disembunyikan.
 */
export function BrandTag({ user, projectId, pill = false }: { user: Actor; projectId: number; pill?: boolean }) {
  const b = projectBrand(db(), user, projectId);
  const cls = pill ? "tag room-brand" : undefined;
  if (!b) return <Link className={cls} href={`/projects/${projectId}`}>Belum ada brand</Link>;
  return <Link className={cls} href={`/brands/${b.id}`}>Brand {b.name}{b.archived ? " (diarsip)" : ""}</Link>;
}

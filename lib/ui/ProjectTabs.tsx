import Link from "next/link";
import type { T } from "../i18n";

/** Pindah antara daftar proyek dan daftar brand. Brand tidak punya menu sendiri di sidebar (permintaan Hans 2026-12-30). */
export function ProjectTabs({ t, now }: { t: T; now: "proyek" | "brand" }) {
  return (
    <nav className="seg" aria-label={t("Bagian proyek", "Project sections")}>
      <Link href="/projects" aria-current={now === "proyek" ? "page" : undefined}>{t("Proyek", "Projects")}</Link>
      <Link href="/brands" aria-current={now === "brand" ? "page" : undefined}>{t("Brand", "Brands")}</Link>
    </nav>
  );
}

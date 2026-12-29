import Link from "next/link";
import { plural, type T } from "../i18n";

/** Pindah antara insight dan komentar di Media sosial. */
export function SocialTabs({ t, now, waiting }: { t: T; now: "insight" | "komentar"; waiting: number }) {
  return (
    <nav className="seg soc-tabs" aria-label={t("Media sosial", "Social media")}>
      <Link href="/media-sosial" aria-current={now === "insight" ? "page" : undefined}>Insight</Link>
      <Link href="/media-sosial/komentar" aria-current={now === "komentar" ? "page" : undefined}>{t("Komentar", "Comments")}{waiting > 0 && <span className="soc-n1" aria-label={t(`${waiting} menunggu`, `${waiting} ${plural(waiting, "comment")} waiting`)}>{waiting > 99 ? "99+" : waiting}</span>}</Link>
    </nav>
  );
}

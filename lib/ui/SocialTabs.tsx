import Link from "next/link";
import { plural, type T } from "../i18n";
import { Icon } from "./Icon";

/** Pindah antara insight dan komentar di Media sosial: ikon di ujung kanan kepala halaman. Di HP hanya ikon halaman lainnya. */
export function SocialTabs({ t, now, waiting }: { t: T; now: "insight" | "komentar"; waiting: number }) {
  const comments = t("Komentar", "Comments") + (waiting ? t(`, ${waiting} menunggu`, `, ${waiting} ${plural(waiting, "comment")} waiting`) : "");
  const tab = (key: typeof now) => ({ className: `icsel${now === key ? " on" : ""}`, "aria-current": now === key ? ("page" as const) : undefined });
  return (
    <nav className="soc-nav" aria-label={t("Media sosial", "Social media")}>
      <Link href="/media-sosial" {...tab("insight")} aria-label="Insight" title="Insight"><Icon name="trend" /></Link>
      <Link href="/media-sosial/komentar" {...tab("komentar")} aria-label={comments} title={comments}><Icon name="chat" />{waiting > 0 && <span className="soc-n1" aria-hidden="true">{waiting > 99 ? "99+" : waiting}</span>}</Link>
    </nav>
  );
}

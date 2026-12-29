import type { T } from "../i18n";
import type { SocialTotals } from "../social";
import { Icon } from "./Icon";

/** 12345 -> "12.345"; mulai 100.000 disingkat ("1,2 jt"). null = platform tidak memberi angkanya. */
export function count(t: T, n: number | null | undefined): string {
  if (n == null) return "-";
  return Math.abs(n) >= 100_000 ? n.toLocaleString(t.locale, { notation: "compact", maximumFractionDigits: 1 }) : n.toLocaleString(t.locale);
}

export const signed = (t: T, n: number) => (n > 0 ? `+${count(t, n)}` : count(t, n));

/** Angka ringkasan media sosial, dipakai di halaman Media sosial dan Dashboard. `posts` = jumlah konten diketahui (paket Gold). */
export function SocialKpis({ t, totals, posts }: { t: T; totals: SocialTotals; posts: boolean }) {
  const C = (c: string, i = c) => ({ "--c": c, "--i": i }) as React.CSSProperties;
  const span = t("30 hari terakhir", "Last 30 days");
  return (
    <>
      <div className="kpi" style={C((totals.gained ?? 0) < 0 ? "var(--warn)" : "var(--t-green)")}>
        <span className="kpi-l"><Icon name="people" />{t("Pengikut", "Followers")}</span>
        <b className="kpi-v">{count(t, totals.followers)}</b>
        <span className="kpi-s">{totals.gained === null ? t("Saat ini", "Current") : t(`${signed(t, totals.gained)} dalam 30 hari`, `${signed(t, totals.gained)} in 30 days`)}</span>
      </div>
      <div className="kpi" style={C("var(--t-blue)", "#0071e3")}>
        <span className="kpi-l"><Icon name="eye" />{t("Tayangan", "Views")}</span>
        <b className="kpi-v">{count(t, totals.views)}</b>
        <span className="kpi-s">{span}</span>
      </div>
      <div className="kpi" style={C("#ff2d55")}>
        <span className="kpi-l"><Icon name="heart" />{t("Interaksi", "Engagements")}</span>
        <b className="kpi-v">{count(t, totals.interactions)}</b>
        <span className="kpi-s">{span}</span>
      </div>
      {posts && (
        <div className="kpi" style={C("#5856d6")}>
          <span className="kpi-l"><Icon name="post" />{t("Konten terbit", "Published posts")}</span>
          <b className="kpi-v">{count(t, totals.posts)}</b>
          <span className="kpi-s">{span}</span>
        </div>
      )}
    </>
  );
}

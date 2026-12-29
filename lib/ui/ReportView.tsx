import { seriesVar } from "../chartColors";
import { REPORT_METRICS, metricPoints, reportKpis, type ClientReport, type Metric, type ReportData, type ReportKpi, type ReportSection } from "../clientReport";
import type { T } from "../i18n";
import { Icon } from "./Icon";
import { ReportChart } from "./ReportChart";
import { count, signed } from "./SocialKpis";

const LOOK: Record<ReportKpi["key"], [icon: Parameters<typeof Icon>[0]["name"], color: string]> = {
  followers: ["people", "#34c759"], views: ["eye", "#0071e3"], interactions: ["heart", "#ff2d55"], posts: ["post", "#5856d6"], tasks: ["check", "#ff9500"],
};

function Performance({ t, social }: { t: T; social: NonNullable<ReportData["social"]> }) {
  const { accounts, top, takenAt, days } = social;
  const metrics = (Object.keys(REPORT_METRICS) as Metric[]).filter((k) => accounts.some((a) => metricPoints(a, k).length > 1));
  const dates = [...new Set(accounts.flatMap((a) => a.daily.map((d) => d.date)))];
  const num = (a: (typeof accounts)[number], k: "views" | "interactions") => {
    const v = a[k]?.total ?? a.window?.[k] ?? null;
    if (v === null) return null;
    const note = a[k] ? (a[k].days < days ? t(`${a[k].days} dari ${days} hari`, `${a[k].days} of ${days} days`) : null) : t(`30 hari sampai ${t.date(a.window!.until)}`, `30 days to ${t.date(a.window!.until)}`);
    return <>{v.toLocaleString(t.locale)}{note && <small className="muted">{note}</small>}</>;
  };
  const max = Math.max(1, top[0]?.interactions ?? 1);
  return (
    <>
      {metrics.length > 0 && (
        <ReportChart metrics={metrics.map((key) => ({ key, label: t(REPORT_METRICS[key]) }))} days={Object.fromEntries(dates.map((d) => [d, t.date(d)]))}
          series={accounts.map((a, i) => ({ name: `${a.platform} ${a.handle}`, color: seriesVar(i), points: Object.fromEntries(metrics.map((k) => [k, metricPoints(a, k)])) }))} />
      )}
      <table className="rt rp-acc">
        <thead><tr><th>{t("Akun", "Account")}</th><th className="r">{t("Pengikut", "Followers")}</th><th className="r">{t("Tayangan", "Views")}</th><th className="r">{t("Interaksi", "Engagements")}</th><th className="r">{t("Konten terbit", "Published posts")}</th></tr></thead>
        <tbody>
          {accounts.map((a, i) => {
            const views = num(a, "views"), inter = num(a, "interactions");
            return (
              <tr key={`${a.platform}${a.handle}`}>
                <td className="pri"><i className="rp-dot" style={{ background: seriesVar(i) }} />{a.platform} {a.handle}</td>
                <td className={a.followers ? "r" : "r nil"} data-l={t("Pengikut", "Followers")}>{a.followers ? <>{a.followers.value.toLocaleString(t.locale)}{a.followers.change !== null && <small className="muted">{signed(t, a.followers.change)}</small>}</> : "-"}</td>
                <td className={views ? "r" : "r nil"} data-l={t("Tayangan", "Views")}>{views ?? "-"}</td>
                <td className={inter ? "r" : "r nil"} data-l={t("Interaksi", "Engagements")}>{inter ?? "-"}</td>
                <td className="r" data-l={t("Konten terbit", "Published posts")}>{a.posts.count}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {top.length > 0 && (
        <>
          <h4>{t("Konten dengan interaksi tertinggi", "Posts with the most engagements")}</h4>
          <ol className="rp-top">
            {top.map((p, n) => {
              const inner = (
                <>
                  <span className="rp-c"><b>{p.caption || t("Tanpa caption", "No caption")}</b><span className="muted">{accounts[p.account].platform} · {t.date(p.date)}</span></span>
                  <span className="rp-b"><i style={{ width: `${Math.max(2, (p.interactions / max) * 100)}%`, background: seriesVar(p.account) }} /></span>
                  <span className="rp-v"><b>{p.interactions.toLocaleString(t.locale)}</b> {t("interaksi", "engagements")}{p.views !== null && <span className="muted">{t(`${p.views.toLocaleString(t.locale)} tayangan`, `${p.views.toLocaleString(t.locale)} views`)}</span>}</span>
                </>
              );
              return <li key={n}>{p.url ? <a href={p.url} target="_blank" rel="noreferrer">{inner}</a> : <div>{inner}</div>}</li>;
            })}
          </ol>
        </>
      )}
      {takenAt && <p className="muted rp-src">{t(`Sumber: statistik platform, diambil ${t.date(takenAt, true)}.`, `Source: platform statistics, retrieved ${t.date(takenAt, true)}.`)}</p>}
    </>
  );
}

function Text({ s }: { s: ReportSection }) {
  return s.blocks.map((b, n) => {
    if (b.t === "paragraf") return <p key={n}>{b.text}</p>;
    const items = b.items.map((x, i) => <li key={i}>{x}</li>);
    return b.numbered ? <ol key={n}>{items}</ol> : <ul key={n}>{items}</ul>;
  });
}

/** Laporan klien sebagai indikator dan grafik. Isinya sama dengan PDF (lib/pdfReport.ts): ubah keduanya bersamaan. */
export function ReportView({ t, r }: { t: T; r: ClientReport }) {
  const kpis = reportKpis(r.data, t);
  return (
    <div className="rp">
      {kpis.length > 0 && (
        <div className="rp-k">
          {kpis.map((k) => (
            <div key={k.key} style={{ "--c": LOOK[k.key][1], "--i": LOOK[k.key][1] } as React.CSSProperties}>
              <span className="kpi-l"><Icon name={LOOK[k.key][0]} />{k.label}</span>
              <b>{count(t, k.value)}{k.of !== undefined && <small> / {k.of}</small>}</b>
              {k.of !== undefined && <span className="rp-b"><i style={{ width: `${(k.value / k.of) * 100}%`, background: "var(--c)" }} /></span>}
              {k.note && <span className="muted">{k.note}</span>}
            </div>
          ))}
        </div>
      )}
      {r.sections.map((s, n) => (
        <section key={n}>
          {s.title && <h3>{s.title}</h3>}
          {s.chart && r.data.social && <Performance t={t} social={r.data.social} />}
          <Text s={s} />
        </section>
      ))}
    </div>
  );
}

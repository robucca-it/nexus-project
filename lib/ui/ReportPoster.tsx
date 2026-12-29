"use client";

import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-700.css";
import "@fontsource/inter/latin-800.css";
import { useEffect, useId, useRef, useState } from "react";
import type { Agency } from "../config";
import { ART, ART_ARCH, ART_JOINTS, ART_SHAPES } from "../posterArt";
import {
  POST_TYPES, REPORT_METRICS, accountName, accountRank, accountShares, accountValue, postRate, posterText, reportInsights, reportKpis, reportMetrics, reportSeries, seriesLine, weekday, weekdayAverages,
  type Insight, type Metric, type ReportData, type ReportKpi, type ReportSection, type ReportSocial, type ReportTop,
} from "../reportStats";
import { compact, niceTicks, tickLabels } from "../ticks";
import { Icon } from "./Icon";
import { useT } from "./Lang";
import { Logo } from "./Logo";

/** Tanggal diformat di server supaya sama persis di peramban. */
export type PosterProps = { id: number; agency: Agency; client: string; month: string; range: string; taken: string | null; days: Record<string, string>; data: ReportData; sections: ReportSection[] };

const DAY = 86_400_000;
const shade = (rank: number) => `var(--po-${Math.min(rank, 5)})`;

function Art({ agency }: { agency: Agency }) {
  const id = useId();
  return (
    <div className="po-art" aria-hidden="true">
      <svg viewBox={`0 0 ${ART.w} ${ART.h}`}>
        <defs>
          <clipPath id={`${id}c`}><path d={ART_ARCH} /></clipPath>
          {ART_SHAPES.map((s, n) => <linearGradient key={n} id={`${id}${n}`} gradientUnits="userSpaceOnUse" x1={s.g[0]} y1={s.g[1]} x2={s.g[2]} y2={s.g[3]}><stop stopColor={s.from} /><stop offset="1" stopColor={s.to} /></linearGradient>)}
        </defs>
        <g clipPath={`url(#${id}c)`}>
          {ART_SHAPES.map((s, n) => <path key={n} d={s.d} fill={`url(#${id}${n})`} />)}
          {ART_JOINTS.map((j) => <path key={j.d} d={j.d} fill="none" stroke={j.color} strokeWidth=".6" opacity=".7" />)}
        </g>
      </svg>
      <Logo agency={agency} className={agency === "NRT" ? undefined : "wide"} />
    </div>
  );
}

/** Angka yang bergerak ke nilai barunya saat saringan berubah. Tampilan pertama langsung nilai akhirnya. */
function Num({ value, show }: { value: number; show: (n: number) => string }) {
  const [now, setNow] = useState(value);
  const last = useRef(value);
  useEffect(() => {
    const from = last.current;
    last.current = value;
    if (from === value) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches, start = performance.now();
    let id = requestAnimationFrame(function step(at) {
      const k = still ? 1 : Math.min(1, (at - start) / 420), e = 1 - (1 - k) ** 3;
      setNow(k === 1 ? value : from + (value - from) * e);
      if (k < 1) id = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(id);
  }, [value]);
  return show(now);
}

function Kpi({ k, on, pick }: { k: ReportKpi; on: boolean; pick: (() => void) | null }) {
  const t = useT();
  const show = (n: number) => (k.key === "rate" ? `${n.toLocaleString(t.locale, { maximumFractionDigits: 1 })}%` : k.key === "tasks" ? k.text : compact(n, t.lang));
  const inner = (
    <>
      <span>{k.label}</span>
      <b><Num value={k.value} show={show} /></b>
      {k.change && <span className={`po-ch${k.change.up ? "" : " dn"}`}><i />{k.change.text}</span>}
      {k.note && <small>{k.note}</small>}
    </>
  );
  return pick ? <button type="button" className="po-kpi" aria-pressed={on} onClick={pick}>{inner}</button> : <div className="po-kpi">{inner}</div>;
}

function Chart({ social, metric, only, days, posts, post, pickPost }: { social: ReportSocial; metric: Metric; only: number | null; days: Record<string, string>; posts: ReportTop[]; post: ReportTop | undefined; pickPost: (p: ReportTop) => void }) {
  const t = useT();
  const id = useId();
  const [at, setAt] = useState<string | null>(null);
  const s = reportSeries(social, metric, only), pts = s.points;
  const values = pts.map((p) => p.value), top = Math.max(...values);
  const ticks = niceTicks(metric === "followers" ? Math.min(...values) : 0, top), labels = tickLabels(ticks, t.lang);
  const lo = ticks[0], hi = Math.max(lo + 1, ticks[ticks.length - 1]);
  const from = Date.parse(pts[0].date), span = Math.max(DAY, Date.parse(pts[pts.length - 1].date) - from);
  const x = (d: string) => ((Date.parse(d) - from) / span) * 100, y = (v: number) => 100 - ((v - lo) / (hi - lo)) * 100;
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(2)} ${y(p.value).toFixed(2)}`).join("");
  const cur = pts.findIndex((p) => p.date === at), last = pts[pts.length - 1], spoken = pts[cur] ?? last;
  const move = (clientX: number, el: HTMLElement) => {
    const box = el.getBoundingClientRect(), px = ((clientX - box.left) / box.width) * 100;
    setAt(pts.reduce((a, b) => (Math.abs(x(b.date) - px) < Math.abs(x(a.date) - px) ? b : a)).date);
  };
  const marks = posts.filter((p, i) => posts.findIndex((q) => q.date === p.date) === i).flatMap((p) => { const d = pts.find((q) => q.date === p.date); return d ? [{ p, d }] : []; });
  const nf = (n: number) => n.toLocaleString(t.locale);
  const step = cur > 0 ? pts[cur].value - pts[cur - 1].value : 0;
  const seen = pts[cur] && posts.find((p) => p.date === pts[cur].date);
  const n = Math.min(5, pts.length), axis = Array.from({ length: n }, (_, i) => pts[Math.round((i * (pts.length - 1)) / (n - 1))]);
  return (
    <div className="po-chart">
      <div className="po-y" aria-hidden="true">{ticks.map((k, i) => <span key={k} style={{ top: `${y(k)}%` }}>{labels[i]}</span>)}<i>{labels.reduce((a, b) => (b.length > a.length ? b : a))}</i></div>
      <div className="po-plot" onPointerLeave={() => setAt(null)}>
        <div className="po-hit" role="slider" tabIndex={0} aria-label={t(`${t(REPORT_METRICS[metric])} per hari`, `${t(REPORT_METRICS[metric])} per day`)} aria-valuemin={0} aria-valuemax={pts.length - 1} aria-valuenow={pts.indexOf(spoken)}
          aria-valuetext={`${days[spoken.date]}: ${nf(spoken.value)}`} onPointerMove={(e) => move(e.clientX, e.currentTarget)} onPointerDown={(e) => move(e.clientX, e.currentTarget)} onBlur={() => setAt(null)}
          onKeyDown={(e) => {
            const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
            if (!by) return;
            e.preventDefault();
            setAt(pts[Math.min(pts.length - 1, Math.max(0, cur < 0 ? pts.length - 1 : cur + by))].date);
          }}>
          {ticks.map((k) => <i key={k} className="po-g" style={{ top: `${y(k)}%` }} />)}
          {/* key: garis digambar ulang dari kiri setiap kali isinya berganti */}
          <svg key={`${metric}${only}`} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop stopColor="var(--po-0)" stopOpacity=".34" /><stop offset="1" stopColor="var(--po-0)" stopOpacity=".04" /></linearGradient></defs>
            <path d={`${line}L100 100L0 100Z`} fill={`url(#${id})`} />
            <path className="po-line" d={line} vectorEffect="non-scaling-stroke" />
          </svg>
          {cur < 0 && <><i className="po-end" style={{ top: `${y(last.value)}%` }} /><b className="po-tip" style={{ top: `${y(last.value)}%` }}>{compact(last.value, t.lang)}</b></>}
          {cur >= 0 && (
            <>
              <i className="po-x" style={{ left: `${x(pts[cur].date)}%` }} />
              <i className="po-end" style={{ left: `${x(pts[cur].date)}%`, top: `${y(pts[cur].value)}%` }} />
              <div className={`po-card${x(pts[cur].date) > 50 ? " l" : ""}`} style={{ left: `${x(pts[cur].date)}%` }}>
                <span>{days[pts[cur].date]}</span>
                <b>{nf(pts[cur].value)}{cur > 0 && step !== 0 && <em className={step > 0 ? "" : "dn"}>{step > 0 ? "+" : "-"}{nf(Math.abs(step))}</em>}</b>
                {s.accounts.length > 1 && pts[cur].parts.map((p) => <span key={p.account} className="po-part">{accountName(social, p.account)}<b>{nf(p.value)}</b></span>)}
                {seen && <span className="po-seen">{seen.caption || t("Tanpa caption", "No caption")}</span>}
              </div>
            </>
          )}
        </div>
        {marks.map(({ p, d }) => (
          <button key={p.date} type="button" className="po-mark" aria-pressed={post?.date === p.date} style={{ left: `${x(d.date)}%`, top: `${y(d.value)}%` }} onPointerEnter={() => setAt(d.date)} onFocus={() => setAt(d.date)} onBlur={() => setAt(null)}
            onClick={() => pickPost(p)} aria-label={t(`Tampilkan konten ${days[p.date]}`, `Show the post from ${days[p.date]}`)} />
        ))}
      </div>
      <div className="po-d" aria-hidden="true">{axis.map((p) => <span key={p.date}>{days[p.date]}</span>)}</div>
      {marks.length > 0 && <p className="po-cap"><i className="po-mark" />{t("Tanggal konten terbaik terbit", "Days the top posts went live")}</p>}
    </div>
  );
}

function Accounts({ social, metric, only, pick }: { social: ReportSocial; metric: Metric; only: number | null; pick: (i: number | null) => void }) {
  const t = useT();
  const [peek, setPeek] = useState<number | null>(null);
  const rank = accountRank(social), share = accountShares(social, metric);
  const rows = [...share.rows].sort((a, b) => rank[a.account] - rank[b.account]);
  const lead = rows.reduce((a, b) => (b.pct > a.pct ? b : a));
  const mid = rows.find((r) => r.account === (peek ?? only)) ?? lead;
  const color = (i: number) => (only === null || only === i ? (only === i ? "var(--po-0)" : shade(rank[i])) : "var(--po-off)");
  const seen = rows.filter((r) => r.pct > 0), gap = seen.length > 1 ? 1 : 0;
  const week = weekdayAverages(social, metric, only), max = week ? Math.max(...week.avg) : 0;
  const whole = (n: number) => `${Math.round(n)}%`;
  return (
    <div>
      <h3>{t("Akun", "Accounts")}</h3>
      <p className="po-sub">{t(`Bagian ${t(REPORT_METRICS[share.metric]).toLowerCase()} tiap akun.`, `Each account's share of ${t(REPORT_METRICS[share.metric]).toLowerCase()}.`)}</p>
      <div className="po-acc">
        <div className="po-donut">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            {seen.map((r, n) => <circle key={r.account} cx="50" cy="50" r="40" pathLength="100" style={{ stroke: color(r.account) }} strokeDasharray={`${Math.max(0.5, r.pct - gap)} 100`} strokeDashoffset={-seen.slice(0, n).reduce((a, b) => a + b.pct, 0)} />)}
          </svg>
          <span><b>{whole(mid.pct)}</b>{social.accounts[mid.account].platform}</span>
        </div>
        <ul>
          {rows.map((r) => {
            const a = social.accounts[r.account];
            return (
              <li key={r.account}>
                <button type="button" aria-pressed={only === r.account} onClick={() => pick(only === r.account ? null : r.account)} onPointerEnter={() => setPeek(r.account)} onPointerLeave={() => setPeek(null)} disabled={rows.length < 2}>
                  <i style={{ background: color(r.account) }} /><span>{a.platform}<small>{a.handle}</small></span><b>{r.value === null ? "-" : whole(r.pct)}</b>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      {week && (
        <>
          <h4>{t(`Rata-rata ${t(REPORT_METRICS[week.metric]).toLowerCase()} per hari`, `Average ${t(REPORT_METRICS[week.metric]).toLowerCase()} by weekday`)}</h4>
          <ol className="po-week">
            {week.avg.map((v, i) => (
              <li key={i} className={i === week.best ? "on" : undefined}><span>{weekday(i, t)}</span><i><i style={{ width: `${(v / max) * 100}%` }} /></i><b>{compact(v, t.lang)}</b></li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

function Shot({ src, type }: { src: string | null; type: string | null | undefined }) {
  const [bad, setBad] = useState(false);
  return src && !bad
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={src} alt="" loading="lazy" onError={() => setBad(true)} />
    : <Icon name={type === "video" || type === "reel" ? "video" : "photo"} />;
}

function TopPost({ id, social, posts, p, pick, days }: { id: number; social: ReportSocial; posts: ReportTop[]; p: ReportTop; pick: (p: ReportTop) => void; days: Record<string, string> }) {
  const t = useT();
  const src = (x: ReportTop) => (x.post === undefined ? null : `/laporan/${id}/gambar/${x.post}`);
  const detail = ([[t("suka", "likes"), p.likes], [t("komentar", "comments"), p.comments], [t("dibagikan", "shares"), p.shares], [t("disimpan", "saves"), p.saves]] as [string, number | null | undefined][]).filter(([, v]) => v != null);
  const stats = detail.length ? detail : ([[t("interaksi", "engagements"), p.interactions], [t("tayangan", "views"), p.views]] as [string, number | null][]).filter(([, v]) => v !== null);
  const rate = postRate(p, t), a = social.accounts[p.account];
  return (
    <div>
      <h3>{t("Konten terbaik", "Top content")}</h3>
      <p className="po-sub">{t("Interaksi tertinggi bulan ini.", "Most engagements this month.")}</p>
      <div className="po-post" aria-live="polite">
        <div className="po-shot" key={`${p.post}${p.date}`}>
          <Shot src={src(p)} type={p.type} />
          <span>{p.type && POST_TYPES[p.type] ? t(POST_TYPES[p.type]) : a.platform}</span>
        </div>
        <div>
          <dl>{stats.map(([k, v]) => <div key={k}><dd><Num value={v!} show={(n) => compact(n, t.lang)} /></dd><dt>{k}</dt></div>)}</dl>
          {rate && <p className="po-rate"><b>{rate}</b> {t("tingkat interaksi", "engagement rate")}</p>}
        </div>
      </div>
      <p className="po-quote">{p.caption || t("Tanpa caption", "No caption")}<small>{a.platform} · {days[p.date]}{p.url && <a href={p.url} target="_blank" rel="noreferrer">{t("Buka konten", "Open post")}<Icon name="arrowRight" /></a>}</small></p>
      {posts.length > 1 && (
        <div className="po-pick" role="group" aria-label={t("Pilih konten", "Choose a post")}>
          {posts.map((x, i) => <button key={i} type="button" aria-pressed={x === p} onClick={() => pick(x)} aria-label={t(`Konten peringkat ${i + 1}`, `Post ranked ${i + 1}`)}><Shot src={src(x)} type={x.type} /><b>{i + 1}</b></button>)}
        </div>
      )}
    </div>
  );
}

function Blocks({ s }: { s: ReportSection }) {
  return s.blocks.map((b, n) => {
    if (b.t === "paragraf") return <p key={n}>{b.text}</p>;
    const items = b.items.map((x, i) => <li key={i}>{x}</li>);
    return b.numbered ? <ol key={n}>{items}</ol> : <ul key={n}>{items}</ul>;
  });
}

/** Laporan klien bergaya poster yang bisa disaring. Isinya sama dengan PDF (lib/pdfReport.ts): ubah keduanya bersamaan. */
export function ReportPoster(r: PosterProps) {
  const t = useT();
  const social = r.data.social;
  const [only, setOnly] = useState<number | null>(null);
  const [want, setMetric] = useState<Metric>("followers");
  const [picked, setPost] = useState<ReportTop | null>(null);
  const text = posterText(r.sections);
  const metrics = social ? reportMetrics(social, only) : [];
  const metric = metrics.includes(want) ? want : metrics[0];
  const posts = social ? social.top.filter((p) => only === null || p.account === only).slice(0, 5) : [];
  const post = picked && posts.includes(picked) ? picked : posts[0];
  const kpis = reportKpis(r.data, t, only), insights = reportInsights(r.data, t);
  const go = (f: NonNullable<Insight["focus"]>) => {
    if (f.metric) setMetric(f.metric);
    setOnly(f.account ?? null);
    if (f.post !== undefined) setPost(social!.top[f.post]);
  };
  const title = social ? t("Statistik\nMedia Sosial", "Social Media\nStatistics") : t("Laporan\nBulanan", "Monthly\nReport");
  return (
    <article className="po">
      <header className="po-hero">
        <div>
          <p className="po-eye">{r.client}</p>
          <h2>{title}</h2>
          <p className="po-month">{r.month}</p>
          {text.lead && <p className="po-lead">{text.lead}</p>}
        </div>
        <Art agency={r.agency} />
      </header>
      {social && social.accounts.length > 1 && (
        <div className="po-chips" role="group" aria-label={t("Saring akun", "Filter by account")}>
          <button type="button" aria-pressed={only === null} onClick={() => setOnly(null)}>{t("Semua akun", "All accounts")}</button>
          {social.accounts.map((_, i) => <button key={i} type="button" aria-pressed={only === i} onClick={() => setOnly(i)}>{accountName(social, i)}</button>)}
        </div>
      )}
      {kpis.length > 0 && <div className="po-kpis">{kpis.map((k) => { const x = metrics.find((q) => q === k.key); return <Kpi key={k.key} k={k} on={x === metric && x !== undefined} pick={x ? () => setMetric(x) : null} />; })}</div>}
      {social && (
        <>
          <section className="po-row wide">
            <div>
              <div className="po-h">
                <h3>{metric === "followers" ? t("Pertumbuhan pengikut", "Follower growth") : metric ? t(`${t(REPORT_METRICS[metric])} harian`, `Daily ${t(REPORT_METRICS[metric]).toLowerCase()}`) : t("Grafik harian", "Daily chart")}</h3>
                {metrics.length > 1 && <div className="po-tabs" role="group" aria-label={t("Ukuran", "Metric")}>{metrics.map((k) => <button key={k} type="button" aria-pressed={k === metric} onClick={() => setMetric(k)}>{t(REPORT_METRICS[k])}</button>)}</div>}
              </div>
              {metric ? (
                <>
                  <p className="po-sub">{seriesLine(reportSeries(social, metric, only).points, metric, t, (d) => r.days[d])}{only === null && social.accounts.length > 1 && ` ${reportSeries(social, metric).accounts.map((i) => accountName(social, i)).join(", ")}.`}</p>
                  <Chart social={social} metric={metric} only={only} days={r.days} posts={posts} post={post} pickPost={setPost} />
                </>
              ) : <p className="po-sub">{t("Platform tidak memberi angka harian untuk akun ini.", "The platform does not provide daily numbers for this account.")}</p>}
            </div>
            <Accounts social={social} metric={metric ?? "followers"} only={only} pick={setOnly} />
          </section>
        </>
      )}
      {(post || insights.length > 0 || text.note || text.next) && (
        <section className="po-row">
          {social && post && <TopPost id={r.id} social={social} posts={posts} p={post} pick={setPost} days={r.days} />}
          <div>
            {(insights.length > 0 || text.note) && <h3>{t("Poin utama", "Key insights")}</h3>}
            {text.note && <p className="po-note">{text.note}</p>}
            <ul className="po-ins">
              {insights.map((x) => <li key={x.text}>{x.focus ? <button type="button" onClick={() => go(x.focus!)}><Icon name="check" /><span>{x.text}</span><Icon name="arrowRight" /></button> : <div><Icon name="check" /><span>{x.text}</span></div>}</li>)}
            </ul>
            {text.next && <div className="po-next"><b>{t("Langkah berikutnya", "Next steps")}</b>{text.next.length > 1 ? <ol>{text.next.map((x, i) => <li key={i}>{x}</li>)}</ol> : <p>{text.next[0]}</p>}</div>}
          </div>
        </section>
      )}
      {text.rest.length > 0 && <section className="po-text">{text.rest.map((s, n) => <div key={n}>{s.title && <h3>{s.title}</h3>}<Blocks s={s} /></div>)}</section>}
      {social && (
        <details className="po-tbl">
          <summary>{t("Tabel angka", "Data table")}</summary>
          <table className="rt">
            <thead><tr><th>{t("Akun", "Account")}</th>{(["followers", "views", "interactions"] as Metric[]).map((k) => <th key={k} className="r">{t(REPORT_METRICS[k])}</th>)}<th className="r">{t("Konten terbit", "Published posts")}</th></tr></thead>
            <tbody>
              {social.accounts.map((a, i) => (
                <tr key={i}>
                  <td className="pri">{a.platform} {a.handle}</td>
                  {(["followers", "views", "interactions"] as Metric[]).map((k) => { const v = accountValue(a, k), d = k === "followers" || k === "reach" ? null : a[k]; return <td key={k} className={v === null ? "r nil" : "r"} data-l={t(REPORT_METRICS[k])}>{v === null ? "-" : v.toLocaleString(t.locale)}{d && d.days < social.days && <small>{t(`${d.days} dari ${social.days} hari`, `${d.days} of ${social.days} days`)}</small>}</td>; })}
                  <td className="r" data-l={t("Konten terbit", "Published posts")}>{a.posts.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      <footer className="po-foot"><b>{t("Laporan bulanan", "Monthly report")} {r.client}</b><span>{r.range}</span>{r.taken && <span>{t(`Sumber: statistik platform, diambil ${r.taken}.`, `Source: platform statistics, retrieved ${r.taken}.`)}</span>}</footer>
    </article>
  );
}

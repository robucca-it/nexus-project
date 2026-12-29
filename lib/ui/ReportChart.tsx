"use client";

import { useState } from "react";
import { niceTicks, tickLabels } from "../ticks";
import { useT } from "./Lang";

type Point = { date: string; value: number };
export type ReportSeries = { name: string; color: string; points: Record<string, Point[]> };

const DAY = 86_400_000;

/**
 * Grafik harian laporan: pilih satu ukuran (tayangan, pengikut, ...) dan akun yang dibandingkan. Satu sumbu untuk satu
 * ukuran; akun kecil terbaca dengan menyembunyikan akun besar. `days` = nama hari dari server supaya sama di peramban.
 */
export function ReportChart({ metrics, series, days }: { metrics: { key: string; label: string }[]; series: ReportSeries[]; days: Record<string, string> }) {
  const t = useT();
  const [metric, setMetric] = useState(metrics[0].key);
  const [off, setOff] = useState<string[]>([]);
  const [at, setAt] = useState<string | null>(null);
  const has = series.filter((s) => s.points[metric].length > 1);
  const on = has.filter((s) => !off.includes(s.name));
  const lines = on.length ? on : has; // selalu ada yang tampil
  const values = lines.flatMap((s) => s.points[metric].map((p) => p.value));
  const ticks = niceTicks(metric === "followers" ? Math.min(...values) : 0, Math.max(...values));
  const labels = tickLabels(ticks, t.lang), widest = labels.reduce((a, b) => (b.length > a.length ? b : a));
  const lo = ticks[0], hi = Math.max(lo + 1, ticks[ticks.length - 1]);
  const dates = [...new Set(lines.flatMap((s) => s.points[metric].map((p) => p.date)))].sort();
  const from = Date.parse(dates[0]), span = Math.max(DAY, Date.parse(dates[dates.length - 1]) - from);
  const x = (d: string) => ((Date.parse(d) - from) / span) * 100;
  const y = (v: number) => 100 - ((v - lo) / (hi - lo)) * 100;
  const cur = at && dates.includes(at) ? at : null;
  const read = (d: string) => lines.flatMap((s) => { const p = s.points[metric].find((q) => q.date === d); return p ? [{ s, v: p.value }] : []; }).sort((a, b) => b.v - a.v);
  const move = (clientX: number, el: HTMLElement) => {
    const box = el.getBoundingClientRect(), px = ((clientX - box.left) / box.width) * 100;
    setAt(dates.reduce((best, d) => (Math.abs(x(d) - px) < Math.abs(x(best) - px) ? d : best)));
  };
  const last = dates[dates.length - 1], spoken = cur ?? last, label = metrics.find((k) => k.key === metric)!.label;
  const toggle = (name: string) => setOff((o) => {
    const next = o.includes(name) ? o.filter((n) => n !== name) : [...o, name];
    return has.every((s) => next.includes(s.name)) ? [] : next;
  });
  return (
    <div className="rpc">
      <div className="rpc-h">
        <div className="seg" role="group" aria-label={t("Ukuran", "Metric")}>
          {metrics.map((k) => <button key={k.key} type="button" aria-pressed={k.key === metric} onClick={() => { setMetric(k.key); setAt(null); }}>{k.label}</button>)}
        </div>
        {has.length > 1 ? (
          <div className="rpc-l" role="group" aria-label={t("Akun yang ditampilkan", "Accounts shown")}>
            {has.map((s) => <button key={s.name} type="button" aria-pressed={lines.includes(s)} onClick={() => toggle(s.name)}><i style={{ background: s.color }} />{s.name}</button>)}
          </div>
        ) : <span className="rpc-one"><i style={{ background: has[0].color }} />{has[0].name}</span>}
      </div>
      <div className="dch">
        <div className="dch-y" aria-hidden="true">{ticks.map((k, i) => <span key={k} style={{ top: `${y(k)}%` }}>{labels[i]}</span>)}<i>{widest}</i></div>
        <div className="dch-plot" role="slider" tabIndex={0} aria-label={t(`${label} per hari`, `${label} per day`)} aria-valuemin={0} aria-valuemax={dates.length - 1} aria-valuenow={dates.indexOf(spoken)}
          aria-valuetext={`${days[spoken]}: ${read(spoken).map((r) => `${r.s.name} ${r.v.toLocaleString(t.locale)}`).join(", ")}`}
          onPointerMove={(e) => move(e.clientX, e.currentTarget)} onPointerDown={(e) => move(e.clientX, e.currentTarget)} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
          onKeyDown={(e) => {
            const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
            if (!step) return;
            e.preventDefault();
            setAt(dates[Math.min(dates.length - 1, Math.max(0, cur ? dates.indexOf(cur) + step : dates.length - 1))]);
          }}>
          {ticks.map((k) => <i key={k} className="dch-g" style={{ top: `${y(k)}%` }} />)}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {lines.map((s) => {
              const pts = s.points[metric], d = pts.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(2)} ${y(p.value).toFixed(2)}`).join("");
              return (
                <g key={s.name} style={{ color: s.color }}>
                  {lines.length === 1 && <path className="rpc-a" d={`${d}L${x(pts[pts.length - 1].date).toFixed(2)} 100L${x(pts[0].date).toFixed(2)} 100Z`} />}
                  <path className="rpc-p" d={d} vectorEffect="non-scaling-stroke" />
                </g>
              );
            })}
          </svg>
          {cur && (
            <>
              <i className="dch-x" style={{ left: `${x(cur)}%` }} />
              {read(cur).map((r) => <i key={r.s.name} className="dch-p" style={{ left: `${x(cur)}%`, top: `${y(r.v)}%`, background: r.s.color }} />)}
              <span className={`dch-t${x(cur) > 50 ? " l" : ""}`} style={{ left: `${x(cur)}%` }}>
                {days[cur]}
                {read(cur).map((r) => <span key={r.s.name} className="rpc-t"><i style={{ background: r.s.color }} />{lines.length > 1 && r.s.name}<b>{r.v.toLocaleString(t.locale)}</b></span>)}
              </span>
            </>
          )}
        </div>
        <div className="dch-d" aria-hidden="true"><span>{days[dates[0]]}</span>{dates.length > 4 && <span>{days[dates[Math.floor((dates.length - 1) / 2)]]}</span>}<span>{days[last]}</span></div>
      </div>
    </div>
  );
}

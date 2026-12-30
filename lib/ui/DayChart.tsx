"use client";

import { useId, useState } from "react";
import { smoothPath } from "../ticks";

/** Satu titik per hari. Teks sudah diformat server supaya sama persis di peramban. */
export type DayPoint = { date: string; value: number; day: string; label: string };

const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

/**
 * Grafik garis satu seri dengan titik di tiap hari. Sumbu dimulai dari nol, kecuali `fit` (jumlah pengikut: perubahannya kecil dibanding totalnya).
 * Posisi dihitung dari tanggal, jadi hari tanpa data tidak merapatkan garis. Geser atau tombol panah = baca angka harian.
 */
export function DayChart({ points, ticks, label, fit = false }: { points: DayPoint[]; ticks: { value: number; label: string }[]; label: string; fit?: boolean }) {
  const [at, setAt] = useState<number | null>(null);
  const fill = useId();
  const first = points[0].date, span = Math.max(1, daysBetween(first, points[points.length - 1].date));
  const lo = fit ? Math.min(...ticks.map((k) => k.value)) : 0;
  const hi = Math.max(lo + 1, ...ticks.map((k) => k.value));
  const x = (p: DayPoint) => (daysBetween(first, p.date) / span) * 100;
  const y = (v: number) => 100 - ((v - lo) / (hi - lo)) * 100;
  const line = smoothPath(points.map((q) => [x(q), y(q.value)] as const));
  // Tanggal ditulis mundur dari hari terbaru, sekitar delapan label; di HP hanya selang-seling.
  const step = Math.max(1, Math.ceil(span / 7));
  const labels = points.flatMap((q) => { const back = daysBetween(q.date, points[points.length - 1].date) / step; return Number.isInteger(back) ? [{ q, back }] : []; });
  const p = at === null ? null : points[at];
  const move = (clientX: number, el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    const px = ((clientX - box.left) / box.width) * 100;
    setAt(points.reduce((best, q, i) => (Math.abs(x(q) - px) < Math.abs(x(points[best]) - px) ? i : best), 0));
  };
  return (
    <div className="dch">
      <div className="dch-y" aria-hidden="true">{ticks.map((k) => <span key={k.value} style={{ top: `${y(k.value)}%` }}>{k.label}</span>)}</div>
      <div className="dch-plot" role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={points.length - 1} aria-valuenow={at ?? points.length - 1}
        aria-valuetext={`${(p ?? points[points.length - 1]).day}: ${(p ?? points[points.length - 1]).label}`}
        onPointerMove={(e) => move(e.clientX, e.currentTarget)} onPointerDown={(e) => move(e.clientX, e.currentTarget)} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
          if (!step) return;
          e.preventDefault();
          setAt(Math.min(points.length - 1, Math.max(0, (at ?? points.length - 1) + (at === null ? 0 : step))));
        }}>
        {ticks.map((k) => <i key={k.value} className={`dch-g${k.value === lo ? " base" : ""}`} style={{ top: `${y(k.value)}%` }} />)}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id={fill} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--ch)" stopOpacity={0.28} /><stop offset="1" stopColor="var(--ch)" stopOpacity={0.03} /></linearGradient></defs>
          <path fill={`url(#${fill})`} d={`${line}L100 100L0 100Z`} />
          <path className="dch-l" d={line} vectorEffect="non-scaling-stroke" />
        </svg>
        {points.map((q) => <i key={q.date} className={`dch-p${q === p ? " on" : ""}`} style={{ left: `${x(q)}%`, top: `${y(q.value)}%` }} />)}
        {p && (
          <>
            <i className="dch-x" style={{ left: `${x(p)}%` }} />
            <span className={`dch-t${x(p) > 50 ? " l" : ""}`} style={{ left: `${x(p)}%` }}><b>{p.label}</b>{p.day}</span>
          </>
        )}
      </div>
      <div className="dch-d" aria-hidden="true">{labels.map(({ q, back }) => <span key={q.date} className={`${x(q) < 3 ? "l" : x(q) > 97 ? "r" : ""}${back % 2 ? " alt" : ""}`} style={{ left: `${x(q)}%` }}>{q.day}</span>)}</div>
    </div>
  );
}

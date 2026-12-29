"use client";

import { useState } from "react";

/** Satu titik per hari. Teks sudah diformat server supaya sama persis di peramban. */
export type DayPoint = { date: string; value: number; day: string; label: string };

const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

/**
 * Grafik garis satu seri. Sumbu dimulai dari nol, kecuali `fit` (jumlah pengikut: perubahannya kecil dibanding totalnya).
 * Posisi dihitung dari tanggal, jadi hari tanpa data tidak merapatkan garis. Geser atau tombol panah = baca angka harian.
 */
export function DayChart({ points, ticks, label, fit = false }: { points: DayPoint[]; ticks: { value: number; label: string }[]; label: string; fit?: boolean }) {
  const [at, setAt] = useState<number | null>(null);
  const first = points[0].date, span = Math.max(1, daysBetween(first, points[points.length - 1].date));
  const lo = fit ? Math.min(...ticks.map((k) => k.value)) : 0;
  const hi = Math.max(lo + 1, ...ticks.map((k) => k.value));
  const x = (p: DayPoint) => (daysBetween(first, p.date) / span) * 100;
  const y = (v: number) => 100 - ((v - lo) / (hi - lo)) * 100;
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p).toFixed(2)} ${y(p.value).toFixed(2)}`).join("");
  const p = at === null ? null : points[at];
  const move = (clientX: number, el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    const px = ((clientX - box.left) / box.width) * 100;
    setAt(points.reduce((best, q, i) => (Math.abs(x(q) - px) < Math.abs(x(points[best]) - px) ? i : best), 0));
  };
  const mid = points[Math.floor((points.length - 1) / 2)];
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
        {ticks.map((k) => <i key={k.value} className="dch-g" style={{ top: `${y(k.value)}%` }} />)}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className="dch-a" d={`${line}L100 100L0 100Z`} />
          <path className="dch-l" d={line} vectorEffect="non-scaling-stroke" />
        </svg>
        {p && (
          <>
            <i className="dch-x" style={{ left: `${x(p)}%` }} />
            <i className="dch-p" style={{ left: `${x(p)}%`, top: `${y(p.value)}%` }} />
            <span className={`dch-t${x(p) > 50 ? " l" : ""}`} style={{ left: `${x(p)}%` }}><b>{p.label}</b>{p.day}</span>
          </>
        )}
      </div>
      <div className="dch-d" aria-hidden="true"><span>{points[0].day}</span>{points.length > 4 && <span>{mid.day}</span>}<span>{points[points.length - 1].day}</span></div>
    </div>
  );
}

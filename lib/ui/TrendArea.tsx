const DAY = 86_400_000;

/**
 * Grafik kecil di kartu akun: garis dengan bidang gradasi dan titik di nilai tertinggi. Hiasan data; angkanya tertulis di kartu.
 * Dimulai dari nol, kecuali `fit` (pengikut: perubahannya kecil dibanding totalnya). Hari tanpa data tidak merapatkan garis.
 */
export function TrendArea({ id, days, fit = false }: { id: string; days: { date: string; value: number }[]; fit?: boolean }) {
  const values = days.map((d) => d.value);
  const t0 = Date.parse(days[0].date), span = Math.max(DAY, Date.parse(days[days.length - 1].date) - t0);
  const lo = fit ? Math.min(...values) : 0, hi = Math.max(lo + 1, ...values);
  const pts = days.map((d) => [((Date.parse(d.date) - t0) / span) * 100, 92 - ((d.value - lo) / (hi - lo)) * 80] as const);
  // Garis singgung mendatar di tiap titik: lengkungnya tidak pernah melewati nilai aslinya.
  const line = pts.map(([x, y], i) => {
    if (i === 0) return `M${x.toFixed(2)} ${y.toFixed(2)}`;
    const [px, py] = pts[i - 1], mx = ((px + x) / 2).toFixed(2);
    return `C${mx} ${py.toFixed(2)} ${mx} ${y.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)}`;
  }).join("");
  const [tx, ty] = pts[values.indexOf(Math.max(...values))];
  return (
    <div className="tra" aria-hidden="true">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity={0.32} /><stop offset="1" stopColor="currentColor" stopOpacity={0} /></linearGradient></defs>
        <path d={`${line}L100 100L0 100Z`} fill={`url(#${id})`} />
        <path d={line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <i style={{ left: `${tx}%`, top: `${ty}%` }} />
    </div>
  );
}

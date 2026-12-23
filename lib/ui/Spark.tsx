/** Garis kecil jumlah per hari (hiasan data; angkanya tertulis di kartunya). Garis datar = tidak ada apa-apa di rentang itu. */
export function Spark({ values }: { values: number[] }) {
  const W = 64, H = 28, P = 3;
  const top = Math.max(1, ...values);
  const pts = values.map((v, i) => [P + (i * (W - 2 * P)) / Math.max(1, values.length - 1), H - P - (v / top) * (H - 2 * P)] as const);
  // Lengkung dengan garis singgung mendatar di tiap titik: tidak pernah melewati nilai aslinya.
  const d = pts.map(([x, y], i) => {
    if (i === 0) return `M${x.toFixed(1)} ${y.toFixed(1)}`;
    const [px, py] = pts[i - 1];
    const mx = ((px + x) / 2).toFixed(1);
    return `C${mx} ${py.toFixed(1)} ${mx} ${y.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join("");
  return <svg className="spark" viewBox={`0 0 ${W} ${H}`} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

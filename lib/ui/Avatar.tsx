const COLORS = ["#0071e3", "#5856d6", "#ff9500", "#34c759", "#ff2d55", "#af52de", "#30b0c7", "#8e8e93"];

function initials(name: string) {
  const w = name.trim().split(/\s+/);
  return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 1)).toUpperCase();
}

// Avatar inisial berwarna stabil per nama; `square` untuk klien (sudut membulat, bukan lingkaran).
export function Avatar({ name, square }: { name: string; square?: boolean }) {
  const hue = [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length;
  return <span className={`av${square ? " sq" : ""}`} style={{ "--c": COLORS[hue] } as React.CSSProperties} aria-hidden="true">{initials(name)}</span>;
}

export function Named({ name, square }: { name: string; square?: boolean }) {
  return <span className="nm"><Avatar name={name} square={square} /><span>{name}</span></span>;
}

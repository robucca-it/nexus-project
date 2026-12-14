import { avatarOf, avatarSrc } from "@/lib/avatars";

const COLORS = ["#0071e3", "#5856d6", "#ff9500", "#34c759", "#ff2d55", "#af52de", "#30b0c7", "#8e8e93"];
const hueOf = (name: string) => [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length;

function initials(name: string) {
  const w = name.trim().split(/\s+/);
  return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 1)).toUpperCase();
}

// Orang: ikon foto profil (SVG) di lingkaran gelap. Klien (`square`): inisial di kotak membulat.
export function Avatar({ name, square, emoji, size }: { name: string; square?: boolean; emoji?: string | null; size?: number }) {
  const style = { "--c": COLORS[hueOf(name)], ...(size ? { "--s": `${size}px` } : {}) } as React.CSSProperties;
  if (square) return <span className="av sq" style={style} aria-hidden="true">{initials(name)}</span>;
  // eslint-disable-next-line @next/next/no-img-element -- SVG statis kecil, tidak perlu optimasi next/image
  return <span className="av ic" style={style} aria-hidden="true"><img src={avatarSrc(avatarOf(name, emoji))} alt="" /></span>;
}

export function Named({ name, square, emoji }: { name: string; square?: boolean; emoji?: string | null }) {
  return <span className="nm"><Avatar name={name} square={square} emoji={emoji} /><span>{name}</span></span>;
}

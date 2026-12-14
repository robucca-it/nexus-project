const COLORS = ["#0071e3", "#5856d6", "#ff9500", "#34c759", "#ff2d55", "#af52de", "#30b0c7", "#8e8e93"];
const hueOf = (name: string) => [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length;
/** Warna tetap per nama; sama dengan warna avatar orang itu. */
export const colorOf = (name: string) => COLORS[hueOf(name)];

function initials(name: string) {
  const w = name.trim().split(/\s+/);
  return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 1)).toUpperCase();
}

// `photo`: URL foto profil yang diunggah (lib/avatars.ts avatarUrl); tanpa foto tampil inisial.
// Klien (`square`): inisial di kotak membulat.
export function Avatar({ name, square, photo, size }: { name: string; square?: boolean; photo?: string | null; size?: number }) {
  const style = { "--c": COLORS[hueOf(name)], ...(size ? { "--s": `${size}px` } : {}) } as React.CSSProperties;
  if (photo && !square) {
    // eslint-disable-next-line @next/next/no-img-element -- gambar kecil dari route sendiri, sudah 256 px
    return <span className="av pic" style={style} aria-hidden="true"><img src={photo} alt="" /></span>;
  }
  return <span className={square ? "av sq" : "av"} style={style} aria-hidden="true">{initials(name)}</span>;
}

export function Named({ name, square, photo }: { name: string; square?: boolean; photo?: string | null }) {
  return <span className="nm"><Avatar name={name} square={square} photo={photo} /><span>{name}</span></span>;
}

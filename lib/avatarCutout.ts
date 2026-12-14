// Dipakai di browser sebelum unggah foto profil. Fungsi murni (tanpa DOM) supaya bisa dites.
//
// cutout(): bila gambar tidak punya transparansi (mis. Memoji yang disimpan sebagai JPG berlatar putih),
// latar polos yang tersambung ke tepi gambar dibuat transparan. Warna yang sama di dalam karakter
// (putih mata, gigi) tidak tersentuh karena tidak tersambung ke tepi.
// Hasilnya kotak persegi di sekitar karakter, untuk dipotong lalu diperkecil.

const TOL = 26; // selisih warna maksimum per kanal yang masih dianggap latar (kompresi JPG)
const SOFT = 70; // tepi halus: transisi alpha di luar TOL

export type Box = { x: number; y: number; side: number };

export function cutout(px: Uint8ClampedArray, w: number, h: number): Box | null {
  const n = w * h;
  const corners = [0, w - 1, (h - 1) * w, n - 1];
  const opaque = corners.every((i) => px[i * 4 + 3] >= 250);
  if (opaque) {
    const r = px[0], g = px[1], b = px[2];
    const diff = (i: number) => Math.max(Math.abs(px[i * 4] - r), Math.abs(px[i * 4 + 1] - g), Math.abs(px[i * 4 + 2] - b));
    const bg = new Uint8Array(n);
    const stack: number[] = [];
    const push = (i: number) => { if (!bg[i] && diff(i) <= TOL) { bg[i] = 1; stack.push(i); } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (i >= w) push(i - w);
      if (i < n - w) push(i + w);
    }
    // Latar yang tersambung ke tepi hanya dihapus bila cukup luas; kalau tidak, itu foto biasa.
    let count = 0;
    for (let i = 0; i < n; i++) count += bg[i];
    if (count > n * 0.08) {
      for (let i = 0; i < n; i++) {
        if (bg[i]) { px[i * 4 + 3] = 0; continue; }
        const x = i % w;
        const edge = (x > 0 && bg[i - 1]) || (x < w - 1 && bg[i + 1]) || (i >= w && bg[i - w]) || (i < n - w && bg[i + w]);
        if (edge) px[i * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0, (diff(i) - TOL) / SOFT)));
      }
    }
  }
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (px[(y * w + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  const side = Math.ceil(Math.max(x1 - x0 + 1, y1 - y0 + 1) * 1.08);
  return { x: Math.round((x0 + x1 + 1 - side) / 2), y: Math.round((y0 + y1 + 1 - side) / 2), side };
}

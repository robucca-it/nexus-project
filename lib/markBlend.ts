// Menentukan bagian mana dari hasil model yang ditempel untuk "Tandai bagian" (lib/markImage.ts), pada ukuran kecil.
// Menempel seluruh area tanda apa adanya terlihat sebagai tambalan: model selalu sedikit menggeser warna seluruh
// gambar, dan objek barunya sering sedikit lebih besar dari tandanya. Karena itu:
//   - geseran warna diperkirakan dari bagian yang tidak diubah, lalu dibatalkan;
//   - hanya yang benar-benar berubah yang ditempel, latar di sekitarnya tetap piksel asli;
//   - objek yang sedikit keluar dari tanda ikut utuh, dalam jarak terbatas.
// Hitungan murni atas larik, tanpa dependensi.

/** Beda warna (0..255) yang sudah pasti perubahan, dan yang masih ikut bila menempel pada perubahan itu. */
const CORE = 30, EDGE = 12, SPILL = 18;
/** Geseran warna model yang wajar; lebih dari ini berarti gambarnya memang diubah. */
const MAX_DRIFT = 35;
/** Jarak keluar tanda yang masih diterima, terhadap akar luas tanda. */
const REACH = 0.35;
/** Bila lebih dari bagian ini di sekeliling tanda ikut berubah, model mengecat ulang sekitarnya, bukan objek yang meluber. */
const MAX_SPILL = 0.4;

export type Blend = {
  /** Geseran warna model + 128, tiga kanal; dikurangkan dari hasil model. */
  drift: Uint8Array;
  /** Kepekatan tempelan 0..255. */
  matte: Uint8Array;
  /** true bila tempelan sengaja keluar dari tanda; selain itu pemanggil wajib membatasinya dengan tanda. */
  spills: boolean;
};

/** Rata-rata kotak berjari-jari r; tepi gambar memakai piksel yang ada saja. */
function box(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const run = (from: Float32Array, n: number, lines: number, step: number, jump: number) => {
    const out = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) {
      const at = l * jump;
      let sum = 0;
      for (let i = 0; i < Math.min(r, n); i++) sum += from[at + i * step];
      for (let i = 0; i < n; i++) {
        if (i + r < n) sum += from[at + (i + r) * step];
        if (i - r - 1 >= 0) sum -= from[at + (i - r - 1) * step];
        out[at + i * step] = sum / (Math.min(n - 1, i + r) - Math.max(0, i - r) + 1);
      }
    }
    return out;
  };
  return run(run(src, w, h, 1, w), h, w, w, 1);
}

/** Jarak (piksel, taksiran) ke piksel bertanda terdekat. */
function distance(mask: Uint8Array, w: number, h: number): Float32Array {
  const d = new Float32Array(mask.length);
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? 0 : 1e6;
  const near = (i: number, x: number, y: number, dx: number, dy: number) => {
    if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) d[i] = Math.min(d[i], d[i + dy * w + dx] + (dx && dy ? 1.414 : 1));
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; near(i, x, y, -1, 0); near(i, x, y, 0, -1); near(i, x, y, -1, -1); near(i, x, y, 1, -1); }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; near(i, x, y, 1, 0); near(i, x, y, 0, 1); near(i, x, y, 1, 1); near(i, x, y, -1, 1); }
  return d;
}

/** Selisih rata-rata halus dari piksel berbobot; di tempat yang jauh dari piksel berbobot memakai `far`. */
function smooth(diff: Float32Array[], weight: Float32Array, w: number, h: number, r: number, far: (c: number, i: number) => number): Float32Array[] {
  const twice = (a: Float32Array) => box(box(a, w, h, r), w, h, r);
  const sum = twice(weight);
  return diff.map((d, c) => {
    const part = twice(d.map((v, i) => v * weight[i]));
    return part.map((v, i) => (v + 0.02 * far(c, i)) / (sum[i] + 0.02));
  });
}

/** Selisih terbesar antarkanal setelah geseran warna dibatalkan, dihaluskan supaya bintik kertas tidak terhitung. */
function change(diff: Float32Array[], drift: Float32Array[], w: number, h: number): Float32Array {
  const parts = diff.map((d, c) => box(d.map((v, i) => v - drift[c][i]), w, h, 1));
  return parts[0].map((v, i) => Math.max(Math.abs(v), Math.abs(parts[1][i]), Math.abs(parts[2][i])));
}

function median(d: Float32Array, counts: (i: number) => boolean): number {
  const bins = new Uint32Array(511);
  let n = 0;
  for (let i = 0; i < d.length; i++) if (counts(i)) { bins[Math.round(d[i]) + 255]++; n++; }
  let seen = 0;
  for (let b = 0; b < bins.length; b++) if ((seen += bins[b]) * 2 > n) return b - 255;
  return 0;
}

/** `before`/`after`: RGB berselang-seling; `mask`: 0..255. Semuanya berukuran w x h. */
export function planBlend(before: Uint8Array, after: Uint8Array, mask: Uint8Array, w: number, h: number): Blend {
  const n = w * h;
  const inside = Uint8Array.from(mask, (v) => (v >= 128 ? 1 : 0));
  const area = Math.max(1, inside.reduce((a, v) => a + v, 0));
  const reach = Math.max(4, REACH * Math.sqrt(area));
  const dist = distance(inside, w, h);
  const diff = [0, 1, 2].map((c) => { const d = new Float32Array(n); for (let i = 0; i < n; i++) d[i] = after[i * 3 + c] - before[i * 3 + c]; return d; });

  // Taksiran pertama hanya dari luar tanda; yang bedanya besar atau jauh dari nilai tengah dianggap diubah model.
  const mid = diff.map((d) => median(d, (i) => !inside[i]));
  const plain = new Float32Array(n);
  let known = 0;
  for (let i = 0; i < n; i++) if (dist[i] > 2 && diff.every((d, c) => Math.abs(d[i]) <= MAX_DRIFT && Math.abs(d[i] - mid[c]) < 25)) { plain[i] = 1; known++; }
  // Hampir semua di luar tanda ikut berubah: tidak ada patokan untuk menaksir geseran warna.
  const blind = known < 0.1 * (n - area);
  const r = Math.max(6, Math.round(Math.sqrt(area) * 0.6));
  let drift = blind ? diff.map(() => new Float32Array(n)) : smooth(diff, plain, w, h, r, (c) => mid[c]);
  let delta = change(diff, drift, w, h);

  const isCore = (i: number) => inside[i] === 1 && delta[i] > CORE;
  const count = () => { let k = 0; for (let i = 0; i < n; i++) if (isCore(i)) k++; return k; };
  const enough = Math.max(8, area * 0.01);
  const encode = () => { const out = new Uint8Array(n * 3); for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.max(0, Math.min(255, Math.round(drift[c][i] + 128))); return out; };
  const whole = () => Uint8Array.from(dist, (d) => (d <= 3 ? 255 : 0));
  // Tidak ada objek yang jelas berubah, hanya nada warna atau cahayanya: pakai seluruh area tanda.
  if (count() < enough) return { drift: encode(), matte: whole(), spills: false };

  if (!blind) {
    // Taksiran kedua: latar di dalam dan di dekat tanda ikut dihitung, tidak termasuk objek dan tepinya.
    const busy = box(Float32Array.from(delta, (v) => (v > CORE ? 1 : 0)), w, h, 3);
    const calm = Float32Array.from(delta, (v, i) => (v < 25 && busy[i] === 0 ? 1 : 0));
    const first = drift;
    drift = smooth(diff, calm, w, h, Math.max(4, Math.round(r / 3)), (c, i) => first[c][i]);
    delta = change(diff, drift, w, h);
    if (count() < enough) return { drift: encode(), matte: whole(), spills: false };
  }

  // Perubahan yang menyambung dari dalam tanda; di luar tanda syaratnya lebih ketat dan jaraknya terbatas.
  const grown = new Uint8Array(n);
  const stack: number[] = [];
  for (let i = 0; i < n; i++) if (isCore(i)) { grown[i] = 1; stack.push(i); }
  while (stack.length) {
    const i = stack.pop()!, x = i % w;
    for (const k of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (k < 0 || k >= n || grown[k] || dist[k] > reach || delta[k] <= (inside[k] ? EDGE : SPILL)) continue;
      grown[k] = 1;
      stack.push(k);
    }
  }
  let ring = 0, spill = 0;
  for (let i = 0; i < n; i++) if (!inside[i] && dist[i] <= reach) { ring++; spill += grown[i]; }
  const spills = !blind && spill >= 4 && spill <= ring * MAX_SPILL;
  // Di dalam tanda, perubahan halus yang tidak menyambung (bayangan, percikan) juga ikut.
  const region = Float32Array.from(grown, (v, i) => (inside[i] ? (v || delta[i] > EDGE ? 1 : 0) : spills ? v : 0));
  // Melebar sedikit lalu memudar, supaya tepi objek yang halus tidak terpotong.
  const wide = Float32Array.from(box(region, w, h, 2), (v) => (v > 0.03 ? 1 : 0));
  const soft = box(box(wide, w, h, 1), w, h, 1);
  const matte = new Uint8Array(n);
  for (let i = 0; i < n; i++) matte[i] = Math.round(255 * soft[i] * Math.max(0, Math.min(1, (reach - dist[i]) / (reach * 0.3))));
  return { drift: encode(), matte, spills };
}

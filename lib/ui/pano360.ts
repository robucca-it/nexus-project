// Hitungan arah di panorama 360, terpisah dari Three.js supaya bisa diuji di Node dan dipakai server.
// lon = bujur di gambar dalam derajat: 0 di tepi kiri, 180 di tengah, 360 di tepi kanan. lat = -90 lantai, 90 langit-langit.
export type Look = { lon: number; lat: number };

export const MAX_LAT = 85;
/** Pandangan awal: bagian tengah gambar, yaitu arah kamera di mesin render. */
export const START: Look = { lon: 180, lat: 0 };

const RAD = Math.PI / 180;
export const wrap = (deg: number) => ((deg % 360) + 360) % 360;
/** Selisih putaran terpendek dari `a` ke `b`, -180..180. */
export const turn = (a: number, b: number) => wrap(b - a + 180) - 180;

export function dirOf({ lon, lat }: Look): [number, number, number] {
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lon * RAD), Math.sin(lat * RAD), c * Math.sin(lon * RAD)];
}

export function lookOf(x: number, y: number, z: number): Look {
  return { lon: wrap(Math.atan2(z, x) / RAD), lat: Math.max(-MAX_LAT, Math.min(MAX_LAT, Math.atan2(y, Math.hypot(x, z)) / RAD)) };
}

/**
 * Perkiraan titik kembali di ruang tujuan: arah sebaliknya. Tepat bila kedua panorama dirender dengan arah kamera
 * yang sama; bila tidak, tim menggesernya. Titik di lantai (lat negatif) tetap di lantai, titik di atas dilihat balik ke bawah.
 */
export const backOf = ({ lon, lat }: Look): Look => ({ lon: wrap(lon + 180), lat: lat > 0 ? -lat : lat });

/** Pandangan saat tiba lewat sebuah titik: membelakangi titik kembalinya, jadi arah jalan tidak berubah. */
export const arrival = (back: Look | undefined): Look => (back ? { lon: wrap(back.lon + 180), lat: 0 } : START);

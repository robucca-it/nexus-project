// Hitungan mode jalan di penampil Model 3D, terpisah dari Three.js supaya bisa diuji di Node.
// Satuan GLB dianggap meter (ekspor SketchUp/Blender), jadi mata 1,6 m di atas lantai.
// Model kecil (mis. hasil generate satu benda) diskalakan supaya kamera tetap masuk akal.

export type Box = { min: [number, number, number]; max: [number, number, number] };
export type WalkSetup = {
  eye: number; // tinggi mata di atas lantai
  speed: number; // satuan per detik saat jalan biasa
  radius: number; // jarak minimal ke dinding
  step: number; // tinggi anak tangga yang bisa dinaiki
  start: [number, number, number];
  yaw: number; // 0 = menghadap -Z
};

export const EYE_M = 1.6;

export function walkSetup(box: Box): WalkSetup {
  const [x0, y0, z0] = box.min;
  const [x1, y1, z1] = box.max;
  const height = Math.max(y1 - y0, 0);
  // Bangunan (tinggi >= 2,5 m) memakai mata 1,6 m; benda kecil memakai separuh tingginya.
  const eye = height >= EYE_M / 0.64 ? EYE_M : Math.max(height * 0.5, 0.01);
  const scale = eye / EYE_M;
  // Mulai di luar sisi depan (+Z), menghadap ke tengah model, supaya tidak lahir di dalam dinding.
  const start: [number, number, number] = [(x0 + x1) / 2, y0 + eye, z1 + eye * 2];
  return { eye, speed: 1.6 * scale, radius: 0.3 * scale, step: 0.35 * scale, start, yaw: 0 };
}

// Arah maju dan kanan pada bidang datar untuk sudut yaw (radian, putar di sumbu Y).
export function forward(yaw: number): [number, number] {
  return [-Math.sin(yaw), -Math.cos(yaw)];
}
export function right(yaw: number): [number, number] {
  return [Math.cos(yaw), -Math.sin(yaw)];
}

export const PITCH_LIMIT = 1.4;
export function clampPitch(p: number): number {
  return Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, p));
}

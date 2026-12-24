// Cincin partikel 3D untuk halaman fitur yang masih kosong: ribuan titik di permukaan pita yang
// meliuk, kadang rapat berlipat seperti kain, kadang menyebar jadi debu.
import { mountParticles, type Shape } from "./particles3d";

const shader = /* glsl */ `
void main() {
  float t = uTime;

  // Ujung rapat berputar mengelilingi cincin; saat "open" naik, cincin terbuka jadi huruf C.
  float open = smoothstep(0.45, 1.0, 0.5 + 0.5 * sin(t * 0.42 - 1.4));
  float rel = (aSeed.x * 2.0 - 1.0) * PI;
  float a = rel * (1.0 - 0.36 * open) + t * 0.35;
  vec3 dir = vec3(cos(a), sin(a), 0.0);

  // Seberapa menyebar titik di bagian cincin ini: berpindah pelan, lebih rapat saat cincin terbuka.
  float loose = smoothstep(-0.1, 0.55, noise(vec3(dir.xy * 0.8, t * 0.22)) + 0.2 - 0.6 * open);

  // Penampang pita: elips pipih yang terpuntir di sepanjang cincin.
  float b = aSeed.y * 2.0 * PI;
  float wide = 0.25 + 0.16 * noise(vec3(dir.xy * 1.9, t * 0.3 + 9.0));
  float taper = 1.0 - open * smoothstep(0.7, 1.0, abs(rel) / PI) * 0.6;
  vec2 s = vec2(cos(b) * wide, sin(b) * 0.05) * taper;
  float twist = a * 3.0 + 3.2 * noise(vec3(dir.xy * 1.4, t * 0.25 + 4.0));
  s = mat2(cos(twist), sin(twist), -sin(twist), cos(twist)) * s;
  vec3 p = dir * (1.0 + s.x) + vec3(0.0, 0.0, s.y);

  // Lipatan kain: gelombang besar lalu kerutan halus.
  p += noise3(p * 1.7 + vec3(0.0, 0.0, t * 0.32)) * 0.2;
  p += noise3(p * 3.1 + vec3(0.0, t * 0.4, 0.0)) * 0.11;

  // Debu: titik lepas dari permukaan ke segala arah.
  vec3 dust = (aSeed.zwx * 2.0 - 1.0) * vec3(0.24, 0.24, 0.4) + noise3(aSeed.zwy * 9.0 + t * 0.25) * 0.16;
  // Ujung cincin yang terbuka ikut terurai, tidak terpotong rata.
  loose = max(loose, open * smoothstep(0.78, 1.0, abs(rel) / PI) * 0.5);
  p += dust * loose * (0.35 + 0.65 * aSeed.w);

  vec4 view = modelViewMatrix * vec4(p, 1.0);

  float push = nudge(view, dust);
  float near = clamp((-view.z - 3.3) / 2.4, 0.0, 1.0);
  // Pelangi: satu putaran spektrum di sepanjang cincin, mengalir pelan dan bergeser di dekat kursor.
  finish(view, mix(1.35, 0.8, near) * (0.75 + 0.5 * aSeed.z),
    mix(0.56, 0.38, loose) * mix(1.0, 0.5, near) * (1.0 + 0.7 * push),
    a - t * 0.6 + sin(b) * 0.35 + push * 0.9);
}`;

const ring: Shape = {
  shader,
  maxPoints: 70_000,
  // HP cukup sedikit, layar besar butuh lebih rapat.
  points: (size) => Math.max(size * 100, 24_000),
  pointSize: (size) => Math.min(Math.max(size / 300, 1), 2),
  // Cincin utuh dengan lipatan jelas.
  startAt: 12,
  turn: (r, time, lean) => r.set(-0.35 + 0.3 * Math.sin(time * 0.31) - lean.y * 0.35, 0.45 * Math.sin(time * 0.23) + lean.x * 0.45, 0),
};

export const mount = (canvas: HTMLCanvasElement) => mountParticles(canvas, ring);

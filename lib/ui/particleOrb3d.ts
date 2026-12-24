// Bola partikel 3D selama gambar, video, atau model dibuat: titik tersusun rapi di permukaan bola,
// lalu gelombang menyapu dari satu sisi dan mengurainya jadi debu yang berputar, sampai satu per
// satu titik kembali ke tempatnya. Arah sapuan berganti tiap putaran.
import { mountParticles, type Shape } from "./particles3d";

// Detik per putaran: utuh, tersapu, melayang, utuh lagi.
const CYCLE = 9;

const shader = /* glsl */ `
void main() {
  // Kisi Fibonacci: jarak antar titik merata di seluruh bola.
  float i = float(gl_VertexID);
  float y = 1.0 - 2.0 * (i + 0.5) / uCount;
  float a = i * 2.39996323;
  vec3 dir = vec3(cos(a) * sqrt(1.0 - y * y), y, sin(a) * sqrt(1.0 - y * y));

  float turn = uTime / ${CYCLE.toFixed(1)};
  float phase = fract(turn);
  float side = 0.75 + floor(turn) * 2.4;
  // Arah sapuan dihitung terhadap layar, jadi gelombangnya selalu terlihat dari samping.
  vec3 facing = mat3(modelMatrix) * dir;
  float ahead = 0.5 - 0.5 * dot(facing, normalize(vec3(cos(side), sin(side), 0.35)));

  // Tiap titik lepas saat gelombang tiba dan pulang pada waktunya sendiri.
  float hit = 0.08 + 0.26 * ahead + 0.012 * aSeed.x;
  float home = 0.6 + 0.24 * aSeed.y;
  float loose = smoothstep(hit, hit + 0.05, phase) * (1.0 - smoothstep(home, home + 0.13, phase));
  // Puncak gelombang: titik terlempar keluar sesaat ketika baru lepas.
  float crest = exp(-pow((phase - hit - 0.03) / 0.022, 2.0));

  vec3 dust = aSeed.zwx * 2.0 - 1.0;
  vec3 drift = noise3(dir * 1.6 + aSeed.zwx * 0.7 + vec3(0.0, uTime * 0.28, 0.0));
  vec3 p = dir * (1.0 + loose * (0.34 * aSeed.w - 0.06) + crest * (0.1 + 0.2 * aSeed.z));
  p += (drift * 0.26 + dust * 0.07) * loose;

  vec4 view = modelViewMatrix * vec4(p, 1.0);
  float push = nudge(view, dust * 0.3);
  float near = clamp((-view.z - 3.6) / 2.0, 0.0, 1.0);
  // Pelangi: spektrum membentang di sepanjang bola, mengalir pelan, dan bergeser saat titik lepas.
  finish(view, mix(1.3, 0.75, near) * mix(1.0, 0.7 + 0.7 * aSeed.z, loose),
    mix(1.0, 0.4, near) * mix(1.0, 0.85, loose),
    dot(facing, vec3(0.75, -0.65, 0.1)) * 2.6 - uTime * 0.7 + loose * 0.5 + push * 0.9);
}`;

const orb: Shape = {
  shader,
  maxPoints: 3_200,
  points: (size) => Math.max(size * 8, 1_400),
  pointSize: (size) => Math.min(Math.max(size / 140, 1.7), 2.8),
  // Gelombang baru mulai menyapu: langsung terlihat bergerak, dan bentuk bolanya jelas sebagai gambar diam.
  startAt: 1.4,
  turn: (r, time, lean) => r.set(0.3 - lean.y * 0.6, time * 0.22 + lean.x * 0.9, 0.2),
};

export const mount = (canvas: HTMLCanvasElement) => mountParticles(canvas, orb);

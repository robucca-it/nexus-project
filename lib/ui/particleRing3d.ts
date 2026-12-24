// Cincin partikel 3D untuk halaman fitur yang masih kosong: ribuan titik di permukaan pita yang
// meliuk, kadang rapat berlipat seperti kain, kadang menyebar jadi debu. Semua gerak dihitung di
// vertex shader, jadi CPU hanya mengirim waktu. Dimuat dinamis seperti modelScene3d.ts.
import * as THREE from "three";
import { THEME_KEY } from "./initScript";

const POINTS = 26_000;
// Detik awal: cincin utuh dengan lipatan jelas. Juga jadi gambar diam saat pengguna meminta gerak dikurangi.
const START_AT = 12;

const vertexShader = /* glsl */ `
uniform float uTime, uSize;
attribute vec4 aSeed;
varying float vAlpha;
const float PI = 3.14159265;

vec3 hash(ivec3 p) {
  uvec3 v = uvec3(p + 32768) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3(v >> 8u) / 8388608.0 - 1.0;
}
// Gradient noise 3D, kira-kira -1..1.
float noise(vec3 p) {
  vec3 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  ivec3 c = ivec3(i);
  #define G(x, y, z) dot(hash(c + ivec3(x, y, z)), f - vec3(x, y, z))
  return mix(
    mix(mix(G(0,0,0), G(1,0,0), u.x), mix(G(0,1,0), G(1,1,0), u.x), u.y),
    mix(mix(G(0,0,1), G(1,0,1), u.x), mix(G(0,1,1), G(1,1,1), u.x), u.y), u.z) * 1.4;
}
vec3 noise3(vec3 p) { return vec3(noise(p), noise(p + 31.4), noise(p + 67.9)); }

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
  gl_Position = projectionMatrix * view;
  float near = clamp((-view.z - 3.3) / 2.4, 0.0, 1.0);
  gl_PointSize = uSize * mix(1.35, 0.8, near) * (0.75 + 0.5 * aSeed.z);
  vAlpha = mix(0.4, 0.26, loose) * mix(1.0, 0.45, near);
}`;

const fragmentShader = /* glsl */ `
uniform vec3 uInk;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float alpha = vAlpha * (1.0 - smoothstep(0.3, 0.5, d));
  gl_FragColor = vec4(uInk, alpha);
}`;

/** Pasang animasi di kanvas. Melempar galat bila WebGL tidak tersedia. Mengembalikan fungsi pembersih. */
export function mountParticleRing(canvas: HTMLCanvasElement): () => void {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: "low-power" });
  const ratio = Math.min(window.devicePixelRatio, 2);
  renderer.setPixelRatio(ratio);

  const seeds = new Float32Array(POINTS * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  const geometry = new THREE.BufferGeometry();
  // Three.js menentukan jumlah titik dari "position"; posisi sebenarnya dihitung di shader.
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(POINTS * 3), 3));
  geometry.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 4));
  const uniforms = { uTime: { value: 0 }, uSize: { value: 1 }, uInk: { value: new THREE.Vector3() } };
  const material = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, depthTest: false, depthWrite: false });
  const ring = new THREE.Points(geometry, material);
  ring.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(ring);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10);
  camera.position.z = 4.6;

  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const scheme = window.matchMedia("(prefers-color-scheme: dark)");
  let frame = 0, last = 0, time = START_AT;

  const draw = () => {
    uniforms.uTime.value = time;
    ring.rotation.set(-0.35 + 0.3 * Math.sin(time * 0.31), 0.45 * Math.sin(time * 0.23), 0);
    renderer.render(scene, camera);
  };
  const tick = (now: number) => {
    // Batas 0,1 detik: setelah tab lama tersembunyi, gerak berlanjut dan tidak melompat.
    time += Math.min((now - (last || now)) / 1000, 0.1);
    last = now;
    draw();
    frame = requestAnimationFrame(tick);
  };
  const play = () => {
    cancelAnimationFrame(frame);
    last = 0;
    if (calm.matches) draw();
    else frame = requestAnimationFrame(tick);
  };
  // Warna titik mengikuti warna teks kanvas (var(--ink)), jadi terbaca di mode terang dan gelap.
  const paint = () => {
    const [r = 0, g = 0, b = 0] = (getComputedStyle(canvas).color.match(/[\d.]+/g) ?? []).map(Number);
    uniforms.uInk.value.set(r / 255, g / 255, b / 255);
    draw();
  };
  const resize = () => {
    const size = canvas.clientWidth;
    if (!size) return;
    renderer.setSize(size, canvas.clientHeight, false);
    uniforms.uSize.value = ratio * Math.max(1, size / 210);
    draw();
  };

  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  calm.addEventListener("change", play);
  scheme.addEventListener("change", paint);
  window.addEventListener(THEME_KEY, paint);
  resize();
  paint();
  play();

  return () => {
    cancelAnimationFrame(frame);
    ro.disconnect();
    calm.removeEventListener("change", play);
    scheme.removeEventListener("change", paint);
    window.removeEventListener(THEME_KEY, paint);
    geometry.dispose();
    material.dispose();
    renderer.dispose();
  };
}

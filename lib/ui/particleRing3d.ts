// Cincin partikel 3D untuk halaman fitur yang masih kosong: ribuan titik di permukaan pita yang
// meliuk, kadang rapat berlipat seperti kain, kadang menyebar jadi debu. Semua gerak dihitung di
// vertex shader, jadi CPU hanya mengirim waktu dan posisi kursor. Kanvas mengisi seluruh area kosong; cincin
// menyesuaikan sisi terpendek. Titik di sekitar kursor atau jari tersibak, berpusar, dan kembali
// setelah kursor pergi. Dimuat dinamis seperti modelScene3d.ts.
import * as THREE from "three";
import { THEME_KEY } from "./initScript";

// Jumlah titik mengikuti ukuran cincin: HP cukup sedikit, layar besar butuh lebih rapat.
const MIN_POINTS = 24_000;
const MAX_POINTS = 70_000;
const DISTANCE = 4.6;
// Setengah lebar pandangan di sisi terpendek; jari-jari cincin sekitar 1,2.
const HALF_VIEW = 1.55;
// Detik awal: cincin utuh dengan lipatan jelas. Juga jadi gambar diam saat pengguna meminta gerak dikurangi.
const START_AT = 12;

const vertexShader = /* glsl */ `
uniform float uTime, uSize, uForce;
uniform vec2 uPointer, uTone;
attribute vec4 aSeed;
varying float vAlpha;
varying vec3 vColor;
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

// Warna OKLCH ke sRGB: semua rona tampak sama terang, tidak seperti HSV yang kuningnya menyilaukan.
vec3 oklch(float light, float chroma, float hue) {
  float a = chroma * cos(hue), b = chroma * sin(hue);
  vec3 k = vec3(light + 0.3963378 * a + 0.2158038 * b, light - 0.1055613 * a - 0.0638542 * b, light - 0.0894842 * a - 1.2914855 * b);
  k = k * k * k;
  vec3 rgb = clamp(vec3(
    4.0767417 * k.x - 3.3077116 * k.y + 0.2309699 * k.z,
    -1.2684380 * k.x + 2.6097574 * k.y - 0.3413194 * k.z,
    -0.0041961 * k.x - 0.7034186 * k.y + 1.7076147 * k.z), 0.0, 1.0);
  return mix(12.92 * rgb, 1.055 * pow(rgb, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, rgb));
}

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

  // Kursor: uPointer ada di bidang tengah cincin, diproyeksikan ke kedalaman tiap titik.
  vec2 away = view.xy - uPointer * (-view.z / ${DISTANCE.toFixed(1)});
  float gap = length(away);
  float push = uForce * exp(-gap * gap / 0.16);
  vec2 out2 = away / max(gap, 0.001);
  view.xy += (out2 * 0.36 + vec2(-out2.y, out2.x) * 0.26) * push;
  view.xyz += dust * push * 0.9;
  view.z += push * 0.35;
  gl_Position = projectionMatrix * view;
  float near = clamp((-view.z - 3.3) / 2.4, 0.0, 1.0);
  gl_PointSize = uSize * mix(1.35, 0.8, near) * (0.75 + 0.5 * aSeed.z);
  vAlpha = mix(0.56, 0.38, loose) * mix(1.0, 0.5, near) * (1.0 + 0.7 * push);
  // Pelangi: satu putaran spektrum di sepanjang cincin, mengalir pelan dan bergeser di dekat kursor.
  vColor = oklch(uTone.x, uTone.y, a - t * 0.6 + sin(b) * 0.35 + push * 0.9);
  // Memudar di tepi kanvas supaya titik yang terdorong keluar tidak terpotong lurus.
  vec2 rim = abs(gl_Position.xy / gl_Position.w);
  vAlpha *= 1.0 - smoothstep(0.84, 1.0, max(rim.x, rim.y));
}`;

const fragmentShader = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float alpha = vAlpha * (1.0 - smoothstep(0.3, 0.5, d));
  gl_FragColor = vec4(vColor, alpha);
}`;

/** Pasang animasi di kanvas. Melempar galat bila WebGL tidak tersedia. Mengembalikan fungsi pembersih. */
export function mountParticleRing(canvas: HTMLCanvasElement): () => void {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: "low-power" });
  const ratio = Math.min(window.devicePixelRatio, 2);
  renderer.setPixelRatio(ratio);

  const seeds = new Float32Array(MAX_POINTS * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  const geometry = new THREE.BufferGeometry();
  // Three.js menentukan jumlah titik dari "position"; posisi sebenarnya dihitung di shader.
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX_POINTS * 3), 3));
  geometry.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 4));
  const uniforms = { uTime: { value: 0 }, uSize: { value: 1 }, uTone: { value: new THREE.Vector2() }, uPointer: { value: new THREE.Vector2() }, uForce: { value: 0 } };
  const material = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, depthTest: false, depthWrite: false });
  const ring = new THREE.Points(geometry, material);
  ring.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(ring);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10);
  camera.position.z = DISTANCE;

  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const scheme = window.matchMedia("(prefers-color-scheme: dark)");
  let frame = 0, last = 0, time = START_AT;
  // Tujuan kursor (-1..1 dari tengah kanvas); nilai yang dipakai mengejarnya dengan halus.
  const goal = new THREE.Vector2(), lean = new THREE.Vector2();
  let over = false;

  // Posisi kursor di bidang tengah cincin.
  const spot = new THREE.Vector2();
  const target = () => {
    const halfY = Math.tan((camera.fov * Math.PI) / 360) * DISTANCE;
    return spot.set(goal.x * halfY * camera.aspect, goal.y * halfY);
  };
  const draw = () => {
    uniforms.uTime.value = time;
    // Cincin ikut miring ke arah kursor.
    ring.rotation.set(-0.35 + 0.3 * Math.sin(time * 0.31) - lean.y * 0.35, 0.45 * Math.sin(time * 0.23) + lean.x * 0.45, 0);
    renderer.render(scene, camera);
  };
  const tick = (now: number) => {
    // Batas 0,1 detik: setelah tab lama tersembunyi, gerak berlanjut dan tidak melompat.
    const dt = Math.min((now - (last || now)) / 1000, 0.1);
    time += dt;
    last = now;
    const follow = 1 - Math.exp(-dt * 9), settle = 1 - Math.exp(-dt * 3);
    uniforms.uPointer.value.lerp(target(), follow);
    uniforms.uForce.value += ((over ? 1 : 0) - uniforms.uForce.value) * (over ? follow : settle);
    lean.x += ((over ? goal.x : 0) - lean.x) * settle;
    lean.y += ((over ? goal.y : 0) - lean.y) * settle;
    draw();
    frame = requestAnimationFrame(tick);
  };
  const play = () => {
    cancelAnimationFrame(frame);
    last = 0;
    if (calm.matches) draw();
    else frame = requestAnimationFrame(tick);
  };
  // Terang dan kepekatan warna mengikuti tema: teks terang (var(--ink)) berarti latar gelap.
  const paint = () => {
    const [r = 0, g = 0, b = 0] = (getComputedStyle(canvas).color.match(/[\d.]+/g) ?? []).map(Number);
    if (r + g + b > 382) uniforms.uTone.value.set(0.81, 0.19);
    else uniforms.uTone.value.set(0.6, 0.2);
    draw();
  };
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = (Math.atan(HALF_VIEW / DISTANCE / Math.min(1, camera.aspect)) * 360) / Math.PI;
    camera.updateProjectionMatrix();
    const size = Math.min(w, h);
    geometry.setDrawRange(0, Math.round(THREE.MathUtils.clamp(size * 100, MIN_POINTS, MAX_POINTS)));
    uniforms.uSize.value = ratio * THREE.MathUtils.clamp(size / 300, 1, 2);
    draw();
  };
  const onMove = (e: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    goal.set(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
    // Baru masuk: mulai langsung di bawah kursor, tidak meluncur dari posisi lama.
    if (!over && uniforms.uForce.value < 0.05) {
      uniforms.uPointer.value.copy(target());
    }
    over = true;
  };
  const onLeave = () => { over = false; };
  // Jari yang diangkat dianggap pergi; mouse yang dilepas masih mengarah ke cincin.
  const onUp = (e: PointerEvent) => { if (e.pointerType !== "mouse") over = false; };

  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  canvas.addEventListener("pointerdown", onMove);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("pointercancel", onLeave);
  calm.addEventListener("change", play);
  scheme.addEventListener("change", paint);
  window.addEventListener(THEME_KEY, paint);
  resize();
  paint();
  play();

  return () => {
    cancelAnimationFrame(frame);
    ro.disconnect();
    canvas.removeEventListener("pointerdown", onMove);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerup", onUp);
    canvas.removeEventListener("pointerleave", onLeave);
    canvas.removeEventListener("pointercancel", onLeave);
    calm.removeEventListener("change", play);
    scheme.removeEventListener("change", paint);
    window.removeEventListener(THEME_KEY, paint);
    geometry.dispose();
    material.dispose();
    renderer.dispose();
  };
}

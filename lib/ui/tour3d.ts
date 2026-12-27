// Hitungan Tur 3D (avatar orang ketiga di penampil Model 3D), terpisah dari Three.js supaya bisa
// diuji di Node. Sudut memakai konvensi walk3d.ts: yaw 0 = menghadap -Z, diputar di sumbu Y.
import { forward, right, type Box } from "./walk3d.ts";

export type View = "third" | "first" | "top";
export const VIEWS: View[] = ["third", "first", "top"];
export type Vec3 = [number, number, number];

const TAU = Math.PI * 2;
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Selisih sudut terpendek dari `from` ke `to`, di rentang -PI..PI. */
export function angleDelta(from: number, to: number): number {
  const d = (to - from) % TAU;
  return d > Math.PI ? d - TAU : d < -Math.PI ? d + TAU : d;
}

/** Putar `cur` menuju `target` lewat jalan terpendek, paling banyak `maxStep` radian. */
export function turnToward(cur: number, target: number, maxStep: number): number {
  const d = angleDelta(cur, target);
  return Math.abs(d) <= maxStep ? cur + d : cur + Math.sign(d) * maxStep;
}

/**
 * Arah gerak di bidang datar dari masukan relatif kamera: x = kanan, y = maju (-1..1).
 * Hasilnya vektor satuan [dx, dz] dan besar masukan 0..1; masukan kecil (zona mati) dianggap diam.
 */
export function moveDir(x: number, y: number, camYaw: number, dead = 0.12): { dx: number; dz: number; mag: number } {
  const len = Math.hypot(x, y);
  if (len < dead) return { dx: 0, dz: 0, mag: 0 };
  const [fx, fz] = forward(camYaw), [rx, rz] = right(camYaw);
  const nx = x / len, ny = y / len;
  return { dx: rx * nx + fx * ny, dz: rz * nx + fz * ny, mag: Math.min(1, len) };
}

/** Sudut hadap avatar untuk arah gerak [dx, dz] (kebalikan forward()). */
export const facingOf = (dx: number, dz: number) => Math.atan2(-dx, -dz);

/**
 * Satu langkah jatuh/lompat. `floor` = tinggi lantai di bawah kaki. Mengembalikan posisi baru,
 * kecepatan tegak, dan apakah kaki sudah menapak.
 */
export function fall(y: number, vy: number, floor: number, dt: number, g: number): { y: number; vy: number; grounded: boolean } {
  const nvy = vy - g * dt;
  const ny = y + nvy * dt;
  // Hanya mendarat saat sedang turun: lompatan yang baru dimulai (kaki masih di lantai, atau bingkai
  // pertama ber-dt 0 setelah putaran gambar tidur) tidak boleh langsung dibatalkan.
  return ny <= floor && nvy <= 0 ? { y: floor, vy: 0, grounded: true } : { y: ny, vy: nvy, grounded: false };
}

/**
 * Panjang lengan kamera orang ketiga: jarak yang diinginkan, dipendekkan bila ada dinding di
 * antara kamera dan avatar (`hit` = jarak tabrakan sinar dari avatar ke belakang, null = bebas).
 */
export function boomLength(want: number, hit: number | null, pad: number, min: number): number {
  return hit === null ? want : clamp(hit - pad, min, want);
}

// Nama komponen dari berkas (SketchUp/Blender) yang dianggap daun pintu. "outdoor"/"indoor" tidak
// cocok karena kata harus berdiri sendiri. Bagian di sekitar pintu (kusen, gagang, balok di atas
// pintu, dinding berpintu) ikut menyebut "pintu" tetapi tidak boleh berayun.
const DOOR = /(^|[^a-z])(doors?|pintu|gate|gerbang)([^a-z]|$)/i;
const NOT_LEAF = /(^|[^a-z])(frame|kusen|handle|gagang|knob|hinge|engsel|lock|kunci|stopper|closer|wall|dinding|tembok|sekat|partition|beam|balok|lintel|ambang|header|opening|bukaan|lubang|hole|mat|keset|bell|bel)([^a-z]|$)/i;
const LEAF = /(^|[^a-z])(daun|leaf|panel|slab)([^a-z]|$)/i;
const SLIDING = /(^|[^a-z])(sliding|slide|geser|pocket)([^a-z]|$)/i;
export const isDoorName = (name: string) => DOOR.test(name) && !NOT_LEAF.test(name);
/** Anak di dalam komponen pintu yang merupakan daunnya (bila kusen dan daun dipisah). */
export const isLeafName = (name: string) => LEAF.test(name) && !NOT_LEAF.test(name);
export const isSlidingName = (name: string) => SLIDING.test(name);
// Bagian yang tetap diam saat daun dibuka walau letaknya menempel pada daun, dan daun jendela di samping pintu.
const FIXED = /(^|[^a-z])(frame|kusen|wall|dinding|tembok|sekat|partition|beam|balok|lintel|ambang|threshold|sill|header|opening|bukaan|lubang|hole|mat|keset|stopper)([^a-z]|$)/i;
const WINDOW = /(^|[^a-z])(windows?|jendela)([^a-z]|$)/i;
export const isFixedName = (name: string) => FIXED.test(name);
export const isWindowName = (name: string) => WINDOW.test(name) && !DOOR.test(name);

export type DoorAxes = {
  /** Indeks sumbu lokal: tegak, lebar daun, tebal daun. */
  up: 0 | 1 | 2; wide: 0 | 1 | 2; thin: 0 | 1 | 2;
  /** Titik engsel dan titik ujung bebas daun, di ruang lokal pintu (di dasar daun, tengah tebalnya). */
  hinge: Vec3; free: Vec3;
};

/**
 * Sumbu dan engsel satu pintu dari kotak pembatasnya di ruang lokal.
 * - `upLocal`: arah "atas" dunia dalam ruang lokal pintu (ekspor SketchUp sering memutar sumbu).
 * - `scale`: panjang tiap sumbu lokal di dunia, supaya lebar/tebal dibandingkan dalam ukuran nyata.
 * Engsel dipasang di ujung lebar yang paling dekat dengan titik asal komponen (kebiasaan
 * menggambar pintu: titik asal di sudut engsel); bila titik asal di tengah, ujung minimum.
 */
export function doorAxes(box: Box, upLocal: Vec3, scale: Vec3): DoorAxes {
  const abs = upLocal.map(Math.abs);
  const up = (abs[0] >= abs[1] && abs[0] >= abs[2] ? 0 : abs[1] >= abs[2] ? 1 : 2) as 0 | 1 | 2;
  const [a, b] = ([0, 1, 2] as const).filter((i) => i !== up);
  const size = (i: number) => (box.max[i] - box.min[i]) * scale[i];
  const [wide, thin] = size(a) >= size(b) ? [a, b] : [b, a];
  const atMin = Math.abs(box.min[wide]) <= Math.abs(box.max[wide]);
  const hinge: Vec3 = [0, 0, 0];
  hinge[wide] = atMin ? box.min[wide] : box.max[wide];
  hinge[thin] = (box.min[thin] + box.max[thin]) / 2;
  hinge[up] = upLocal[up] < 0 ? box.max[up] : box.min[up];
  const free: Vec3 = [...hinge];
  free[wide] = atMin ? box.max[wide] : box.min[wide];
  return { up, wide, thin, hinge, free };
}

/**
 * Bentuk daun pintu yang masuk akal untuk dilewati orang (ukuran dunia, meter untuk skala 1):
 * cukup tinggi, tidak terlalu sempit atau lebar, dan pipih. Menyaring pintu lemari kecil, laci,
 * dan benda lain yang kebetulan bernama "pintu".
 */
export function isLeafShape(width: number, height: number, thick: number, scale = 1): boolean {
  return height >= 1.5 * scale && width >= 0.4 * scale && width <= 6 * scale && thick <= 0.5 * scale && thick < width;
}

/**
 * Arah putar pintu di sumbu Y dunia (+1/-1) supaya daun menjauh dari orang yang membukanya.
 * Semua titik [x, z] di dunia. Putaran positif menggeser ujung bebas ke arah (fz, -fx).
 */
export function swingSign(hinge: [number, number], free: [number, number], from: [number, number]): 1 | -1 {
  const fx = free[0] - hinge[0], fz = free[1] - hinge[1];
  const side = (from[0] - hinge[0]) * fz + (from[1] - hinge[1]) * -fx;
  return side > 0 ? -1 : 1;
}

/** Kurva halus 0..1 untuk animasi pintu dan duduk. */
export const ease = (k: number) => { const c = clamp(k, 0, 1); return c * c * (3 - 2 * c); };

/** Hasil sinar mendatar dari tengah dudukan ke satu arah: berapa ketinggian yang tertahan, dan jarak terdekatnya. */
export type BackProbe = { angle: number; levels: number; dist: number };
/**
 * Sandaran kursi dari sinar mendatar di sekeliling dudukan: arah hadap menuju sandaran dan jaraknya, atau
 * null bila tidak ada (bangku tanpa sandaran). Tepi daun meja hanya menahan satu ketinggian, jadi tidak
 * dihitung. Sofa tertahan di tiga sisi: sandaran tangan kiri dan kanan saling meniadakan.
 */
export function findBackrest(probes: BackProbe[]): { angle: number; dist: number } | null {
  let x = 0, z = 0, total = 0;
  for (const p of probes) {
    if (p.levels < 2) continue;
    const w = (p.levels * p.levels) / Math.max(p.dist, 0.05);
    x += Math.sin(p.angle) * w;
    z += Math.cos(p.angle) * w;
    total += w;
  }
  if (!total || Math.hypot(x, z) < 0.2 * total) return null;
  const angle = Math.atan2(x, z);
  let dist = Infinity;
  for (const p of probes) if (p.levels >= 2 && Math.abs(angleDelta(p.angle, angle)) < 0.5) dist = Math.min(dist, p.dist);
  return Number.isFinite(dist) ? { angle, dist } : null;
}

/**
 * Tahap gerakan duduk untuk k = 0..1: `step` melangkah dan berbalik ke depan kursi, lalu `drop` menurunkan
 * badan ke dudukan. `bow` = badan condong ke depan saat turun. Berdiri memutar tahap yang sama ke belakang.
 */
export function sitPhase(k: number): { step: number; drop: number; bow: number } {
  const drop = ease((k - 0.5) / 0.5);
  return { step: ease(k / 0.6), drop, bow: 0.5 * Math.sin(Math.PI * drop) };
}

// Kerangka avatar dalam meter (dikalikan skala model di avatar3d.ts).
export const BODY = { hips: 0.92, thigh: 0.44, shin: 0.44, seatPad: 0.09 };

export type Gait = "idle" | "walk" | "run" | "air" | "sit";
/** Sudut sendi (radian) dan tinggi pinggul (meter). Kaki/lengan positif = mengayun ke depan. */
export type Pose = {
  hips: number; lean: number;
  legL: number; legR: number; kneeL: number; kneeR: number;
  armL: number; armR: number; elbowL: number; elbowR: number;
  /** 0..1: tangan masuk saku (hanya saat diam). */
  pocket: number;
  /** 0..1: sedang duduk. Saat duduk `hips` adalah tinggi mutlak dudukan, bukan hasil panjang kaki. */
  seated: number;
};

/**
 * Pose prosedural. `phase` maju PI tiap satu langkah kaki; `seat` = tinggi dudukan di atas lantai
 * (hanya untuk "sit"). Lutut hanya menekuk ke belakang (>= 0), siku hanya ke depan (>= 0).
 */
export function poseFor(gait: Gait, phase: number, seat = 0.45): Pose {
  if (gait === "sit") {
    const hips = Math.max(seat + BODY.seatPad, 0.2);
    // Paha mendatar; untuk dudukan rendah lutut naik, untuk dudukan tinggi paha menurun, betis tetap tegak.
    const tilt = Math.asin(clamp((BODY.shin - hips) / BODY.thigh, -0.5, 0.6));
    const leg = Math.PI / 2 + tilt;
    return { hips, lean: -0.06, legL: leg, legR: leg, kneeL: leg, kneeR: leg, armL: 0.55, armR: 0.55, elbowL: 0.5, elbowR: 0.5, pocket: 0, seated: 1 };
  }
  if (gait === "air") return { hips: BODY.hips, lean: 0.08, legL: 0.5, legR: -0.25, kneeL: 0.9, kneeR: 0.5, armL: -0.5, armR: 0.6, elbowL: 0.7, elbowR: 0.7, pocket: 0, seated: 0 };
  if (gait === "idle") return { hips: BODY.hips, lean: 0, legL: 0, legR: 0, kneeL: 0, kneeR: 0, armL: -0.04, armR: -0.04, elbowL: 0.3, elbowR: 0.3, pocket: 1, seated: 0 };
  const run = gait === "run";
  const swing = run ? 0.95 : 0.52, bend = run ? 1.45 : 0.85, arm = run ? 0.9 : 0.42, elbow = run ? 1.35 : 0.28;
  const s = Math.sin(phase), c = Math.cos(phase);
  return {
    hips: BODY.hips - (run ? 0.05 : 0.025) + Math.abs(c) * (run ? 0.05 : 0.025),
    lean: run ? 0.2 : 0.04,
    legL: swing * s, legR: -swing * s,
    // Lutut menekuk saat kaki diayun maju (melewati bawah badan), lurus saat menapak.
    kneeL: bend * Math.max(0, c) + 0.06, kneeR: bend * Math.max(0, -c) + 0.06,
    armL: -arm * s, armR: arm * s, elbowL: elbow, elbowR: elbow, pocket: 0, seated: 0,
  };
}

/** Campur dua pose (k = 0..1), untuk transisi halus antar-gerakan. */
export function mixPose(a: Pose, b: Pose, k: number): Pose {
  const o = {} as Pose;
  for (const key of Object.keys(a) as (keyof Pose)[]) o[key] = a[key] + (b[key] - a[key]) * k;
  return o;
}

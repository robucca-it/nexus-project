// Menyusun karakter Tur 3D (public/tur3d/anak.glb) dari model hasil "gambar ke 3D" (misalnya Tripo).
//
//   node --max-old-space-size=8192 scripts/avatar-3d/build.mjs <model-asli.glb> [keluar.glb] [segitiga] [tinggi-meter]
//
// Yang dikerjakan: mengurangi segitiga, mengecilkan tekstur warna, memutar model supaya menghadap -Z
// dengan kaki di y = 0, lalu memberi tulang (Hips, Spine, ThighL/R, ShinL/R) yang digerakkan
// lib/ui/avatar3d.ts. Model asli tidak disimpan di repo karena ukurannya ratusan MB.
//
// Anggapan tentang model asli: satu jala bertekstur, berdiri tegak dengan kaki lurus dan terpisah,
// menghadap +X, tinggi di sumbu Y. Lengan tidak diberi tulang (cocok untuk tangan di saku).
// Angka di R diukur dari model anak laki-laki yang dipakai sekarang; model lain perlu diukur ulang.
// `meshoptimizer` ikut terpasang lewat @types/three (bukan dependensi langsung).
import fs from "node:fs";
import sharp from "sharp";
import { MeshoptSimplifier } from "meshoptimizer";

const [,, src, outPath = "public/tur3d/anak.glb", triArg = "36000", heightArg = "1.65"] = process.argv;
if (!src) throw new Error("Pakai: node scripts/avatar-3d/build.mjs <model-asli.glb> [keluar.glb] [segitiga] [tinggi-meter]");
const HEIGHT = Number(heightArg);
// Titik acuan sebagai bagian dari tinggi badan: sendi pinggul, pangkal badan, lutut, dan jarak kaki dari garis tengah.
const R = { hip: 0.43, spine: 0.45, knee: 0.24, legX: 0.066, hipX: 0.055, kneeZ: 0.012 };
const JOINTS = ["Hips", "Spine", "ThighL", "ShinL", "ThighR", "ShinR"];
const PARENT = { Spine: "Hips", ThighL: "Hips", ThighR: "Hips", ShinL: "ThighL", ShinR: "ThighR" };

// 1. Baca GLB asli.
const file = fs.readFileSync(src);
const jsonLen = file.readUInt32LE(12);
const gltf = JSON.parse(file.subarray(20, 20 + jsonLen).toString("utf8"));
const bin = file.subarray(28 + jsonLen);
const read = (acc, Type, comps) => {
  const a = gltf.accessors[acc], bv = gltf.bufferViews[a.bufferView];
  const start = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0), out = new Type(a.count * comps);
  Buffer.from(out.buffer).set(bin.subarray(start, start + out.byteLength));
  return out;
};
const prim = gltf.meshes[0].primitives[0];
const idx0 = read(prim.indices, Uint32Array, 1), pos0 = read(prim.attributes.POSITION, Float32Array, 3);
const nor0 = read(prim.attributes.NORMAL, Float32Array, 3), uv0 = read(prim.attributes.TEXCOORD_0, Float32Array, 2);
const n0 = pos0.length / 3;
console.log(`asli: ${n0} titik, ${idx0.length / 3} segitiga`);

// 2. Kurangi segitiga sambil menjaga normal dan sambungan tekstur.
await MeshoptSimplifier.ready;
const attr = new Float32Array(n0 * 5);
for (let i = 0; i < n0; i++) { attr.set(nor0.subarray(i * 3, i * 3 + 3), i * 5); attr.set(uv0.subarray(i * 2, i * 2 + 2), i * 5 + 3); }
const [tris] = MeshoptSimplifier.simplifyWithAttributes(idx0, pos0, 3, attr, 5, [0.3, 0.3, 0.3, 0.6, 0.6], null, Number(triArg) * 3, 0.02);
const remap = new Int32Array(n0).fill(-1);
let n = 0;
for (let i = 0; i < tris.length; i++) { if (remap[tris[i]] < 0) remap[tris[i]] = n++; tris[i] = remap[tris[i]]; }
if (n > 65535) throw new Error("Terlalu banyak titik untuk indeks 16-bit; kecilkan jumlah segitiga.");

// 3. Putar (x, y, z) -> (z, y, -x), skalakan ke tinggi yang diminta, dan hitung bobot tulang.
let ymin = Infinity, ymax = -Infinity;
for (let i = 0; i < n0; i++) { ymin = Math.min(ymin, pos0[i * 3 + 1]); ymax = Math.max(ymax, pos0[i * 3 + 1]); }
const k = HEIGHT / (ymax - ymin);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const P = new Float32Array(n * 3), N = new Int8Array(n * 4), U = new Uint16Array(n * 2), J = new Uint8Array(n * 4), W = new Uint8Array(n * 4);
const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
for (let s = 0; s < n0; s++) {
  const i = remap[s];
  if (i < 0) continue;
  const x = pos0[s * 3 + 2] * k, y = (pos0[s * 3 + 1] - ymin) * k, z = -pos0[s * 3] * k;
  P.set([x, y, z], i * 3);
  for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], P[i * 3 + c]); max[c] = Math.max(max[c], P[i * 3 + c]); }
  const nx = nor0[s * 3 + 2], ny = nor0[s * 3 + 1], nz = -nor0[s * 3], nl = Math.hypot(nx, ny, nz) || 1;
  N.set([Math.round((nx / nl) * 127), Math.round((ny / nl) * 127), Math.round((nz / nl) * 127), 0], i * 4);
  U.set([Math.round(Math.min(1, Math.max(0, uv0[s * 2])) * 65535), Math.round(Math.min(1, Math.max(0, uv0[s * 2 + 1])) * 65535)], i * 2);
  // Kaki tegak di pose asal, jadi bobot cukup dari tinggi (h) dan jarak ke garis tengah.
  const h = y / HEIGHT, side = x < 0 ? 2 : 4; // kiri avatar = -X
  const lat = 1 + (smooth(0, 0.03, Math.abs(x) / HEIGHT) - 1) * smooth(0.36, 0.4, h); // di atas selangkangan, garis tengah ikut pinggul
  const leg = (1 - smooth(0.36, 0.46, h)) * lat, shin = 1 - smooth(0.21, 0.27, h), up = smooth(0.42, 0.5, h);
  const w = [(1 - leg) * (1 - up), (1 - leg) * up, 0, 0, 0, 0];
  w[side] = leg * (1 - shin); w[side + 1] = leg * shin;
  const order = [0, 1, 2, 3, 4, 5].sort((a, b) => w[b] - w[a]).slice(0, 4);
  const sum = order.reduce((t, j) => t + w[j], 0), q = order.map((j) => Math.round((w[j] / sum) * 255));
  q[0] += 255 - q.reduce((t, v) => t + v, 0);
  for (let c = 0; c < 4; c++) { J[i * 4 + c] = q[c] > 0 ? order[c] : 0; W[i * 4 + c] = q[c]; }
}

// 4. Tulang: posisi sendi di ruang avatar (meter) dan matriks ikat balik.
const at = {
  Hips: [0, R.hip, 0], Spine: [0, R.spine, 0],
  ThighL: [-R.hipX, R.hip, 0], ShinL: [-R.legX, R.knee, R.kneeZ],
  ThighR: [R.hipX, R.hip, 0], ShinR: [R.legX, R.knee, R.kneeZ],
};
for (const name of JOINTS) at[name] = at[name].map((v) => v * HEIGHT);
const ibm = new Float32Array(16 * JOINTS.length);
JOINTS.forEach((name, j) => ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -at[name][0], -at[name][1], -at[name][2], 1], j * 16));

// 5. Tekstur warna saja, 1024 px. Peta normal dan ORM dibuang supaya berkas kecil.
const image = gltf.images[gltf.textures[gltf.materials[0].pbrMetallicRoughness.baseColorTexture.index].source];
const iv = gltf.bufferViews[image.bufferView];
const tex = await sharp(bin.subarray(iv.byteOffset ?? 0, (iv.byteOffset ?? 0) + iv.byteLength)).resize(1024, 1024).jpeg({ quality: 82, mozjpeg: true }).toBuffer();

// 6. Tulis GLB.
const chunks = [P, N, U, J, W, Uint16Array.from(tris), ibm].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)).concat([tex]);
let offset = 0;
const parts = [], bufferViews = chunks.map((c, i) => {
  const v = { buffer: 0, byteOffset: offset, byteLength: c.byteLength };
  if (i < 5) v.target = 34962;
  if (i === 5) v.target = 34963;
  if (i === 1) v.byteStride = 4;
  const pad = (4 - (c.byteLength % 4)) % 4;
  parts.push(c, Buffer.alloc(pad));
  offset += c.byteLength + pad;
  return v;
});
const nodes = [{ name: "Anak", children: [1, 2] }, { name: "Badan", mesh: 0, skin: 0 }];
for (const name of JOINTS) {
  const p = PARENT[name] ? at[PARENT[name]] : [0, 0, 0];
  const kids = JOINTS.flatMap((c, j) => (PARENT[c] === name ? [j + 2] : []));
  nodes.push({ name, translation: at[name].map((v, c) => +(v - p[c]).toFixed(5)), ...(kids.length ? { children: kids } : {}) });
}
const out = {
  asset: { version: "2.0", generator: "nexus-avatar" },
  extensionsUsed: ["KHR_mesh_quantization"], extensionsRequired: ["KHR_mesh_quantization"],
  scene: 0, scenes: [{ nodes: [0] }], nodes,
  skins: [{ joints: JOINTS.map((_, j) => j + 2), inverseBindMatrices: 6, skeleton: 2 }],
  meshes: [{ name: "Badan", primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, JOINTS_0: 3, WEIGHTS_0: 4 }, indices: 5, material: 0 }] }],
  materials: [{ name: "Anak", pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.78 } }],
  textures: [{ source: 0, sampler: 0 }], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
  images: [{ mimeType: "image/jpeg", bufferView: 7 }],
  accessors: [
    { bufferView: 0, componentType: 5126, count: n, type: "VEC3", min, max },
    { bufferView: 1, componentType: 5120, normalized: true, count: n, type: "VEC3" },
    { bufferView: 2, componentType: 5123, normalized: true, count: n, type: "VEC2" },
    { bufferView: 3, componentType: 5121, count: n, type: "VEC4" },
    { bufferView: 4, componentType: 5121, normalized: true, count: n, type: "VEC4" },
    { bufferView: 5, componentType: 5123, count: tris.length, type: "SCALAR" },
    { bufferView: 6, componentType: 5126, count: JOINTS.length, type: "MAT4" },
  ],
  bufferViews, buffers: [{ byteLength: offset }],
};
let js = Buffer.from(JSON.stringify(out), "utf8");
if (js.length % 4) js = Buffer.concat([js, Buffer.alloc(4 - (js.length % 4), 0x20)]);
const head = Buffer.alloc(20), binHead = Buffer.alloc(8);
head.write("glTF", 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + js.length + offset, 8); head.writeUInt32LE(js.length, 12); head.write("JSON", 16);
binHead.writeUInt32LE(offset, 0); binHead.write("BIN\0", 4);
fs.mkdirSync(outPath.replace(/[^/]*$/, "") || ".", { recursive: true });
fs.writeFileSync(outPath, Buffer.concat([head, js, binHead, ...parts]));
console.log(`keluar: ${outPath}, ${n} titik, ${tris.length / 3} segitiga, ${Math.round((28 + js.length + offset) / 1024)} KB`);

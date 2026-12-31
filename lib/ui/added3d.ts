// Benda yang ditambahkan ke model 3D dari GLB lain (lib/modelObjects.ts): dibaca sekali per file, diskalakan ke tinggi yang
// diminta, diletakkan di atas satu titik, lalu didaftarkan ke katalog. Sesudah itu bendanya bisa dipilih, dipindah, dan
// diwarnai lewat jalur yang sama dengan benda bawaan model (inspect3d.ts, editor3d.ts).
import * as THREE from "three";
import { m } from "../i18n.ts";
import { turnedBox, type Catalog, type Kind, type Material } from "./benda3d.ts";
import type { Edit } from "./edit3d.ts";
import type { Editor } from "./editor3d.ts";
import { clean, pickable, VAGUE, type Inspector } from "./inspect3d.ts";

/** Titik tengah alas benda dalam meter, dan putarannya terhadap sumbu tegak dalam radian. */
export type At = [x: number, y: number, z: number, turn: number];
export type Added = { src: string; name: string; height: number; at: At };
export type Objects = {
  /** Mengunduh dan menyiapkan GLB-nya. Hasilnya lebar dan dalamnya terhadap tingginya. Pesan galatnya layak ditampilkan. */
  ready(src: string): Promise<[number, number]>;
  /** Menaruh benda di adegan. Hasilnya nomor bendanya di katalog. */
  add(o: Added): Promise<number>;
  at(id: number): At;
  /** Tinggi atau letak dasar baru. `edit` = perubahan benda itu yang diterapkan lagi sesudahnya. */
  refit(id: number, to: { height?: number; at?: At }, edit: Edit | undefined): void;
  remove(id: number): void;
  dispose(): void;
};

export const ADDED = m("Benda tambahan", "Added objects");
const MAX_TRIANGLES = 2_000_000, MAX_MATS = 8, SWATCH_PX = 64;

type Proto = { meshes: { geometry: THREE.BufferGeometry; material: THREE.Material; matrix: THREE.Matrix4 }[]; wide: [number, number]; mats: { mat: THREE.Material; info: Material; area: number }[]; first: number | null };

/** Contoh kecil dan warna rata-rata satu tekstur untuk panel. */
function swatch(map: THREE.Texture): { image: string; color: THREE.Color } | null {
  try {
    const cv = document.createElement("canvas"), ctx = cv.getContext("2d", { willReadFrequently: true });
    if (!ctx || !map.image) return null;
    cv.width = cv.height = SWATCH_PX;
    ctx.drawImage(map.image as CanvasImageSource, 0, 0, SWATCH_PX, SWATCH_PX);
    const px = ctx.getImageData(0, 0, SWATCH_PX, SWATCH_PX).data, sum = [0, 0, 0];
    for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += px[i + k];
    const [r, g, b] = sum.map((v) => v / (px.length / 4) / 255);
    return { image: cv.toDataURL("image/jpeg", 0.8), color: new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace) };
  } catch { return null; }
}

function materialInfo(mat: THREE.MeshStandardMaterial): Material {
  const look = mat.map ? swatch(mat.map) : null, color = (mat.color ?? new THREE.Color(1, 1, 1)).clone();
  if (look) color.multiply(look.color);
  return { name: (mat.name && !VAGUE.test(mat.name) && clean(mat.name)) || m("Bahan tanpa nama", "Unnamed material"), color: `#${color.getHexString()}`, image: look?.image, opacity: mat.opacity < 0.95 ? mat.opacity : undefined };
}

/** Isi satu GLB, dibuat setinggi 1 meter dengan titik tengah alasnya di (0,0,0). Nama komponennya tidak dibawa. */
export function readObject(root: THREE.Object3D): Proto {
  root.updateMatrixWorld(true);
  const found: THREE.Mesh[] = [];
  root.traverse((o) => { if (pickable(o)) found.push(o); });
  const size = (g: THREE.BufferGeometry) => (g.index ?? g.attributes.position).count;
  const corners = found.reduce((n, o) => n + size(o.geometry), 0);
  if (!corners) throw new Error(m("File ini tidak berisi benda yang bisa diletakkan.", "This file has no object that can be placed."));
  if (corners / 3 > MAX_TRIANGLES) throw new Error(m("Benda ini terlalu rinci (maksimal 2 juta segitiga). Sederhanakan dulu di Blender atau SketchUp.", "This object is too detailed (maximum 2 million triangles). Simplify it in Blender or SketchUp first."));
  const pts = new Float32Array(found.reduce((n, o) => n + o.geometry.attributes.position.count, 0) * 3), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), area = new Map<THREE.Material, number>();
  let at = 0;
  for (const o of found) {
    const pos = o.geometry.attributes.position, ix = o.geometry.index, start = at, mat = Array.isArray(o.material) ? o.material[0] : o.material;
    for (let i = 0; i < pos.count; i++, at += 3) a.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).toArray(pts, at);
    let sum = 0;
    const v = (i: number, to: THREE.Vector3) => to.fromArray(pts, start + (ix ? ix.getX(i) : i) * 3);
    for (let i = 0, n = size(o.geometry); i + 2 < n; i += 3) { v(i, a); v(i + 1, b).sub(a); v(i + 2, c).sub(a); sum += b.cross(c).length() / 2; }
    area.set(mat, (area.get(mat) ?? 0) + sum);
  }
  const box = turnedBox(pts)!, [w, h, d] = box.size;
  if (!(h > Math.max(w, d) * 1e-4)) throw new Error(m("Benda ini tidak punya tinggi, jadi ukurannya tidak bisa diatur.", "This object has no height, so its size cannot be set."));
  const unit = new THREE.Matrix4().makeScale(1 / h, 1 / h, 1 / h).multiply(new THREE.Matrix4().makeTranslation(-box.center[0], h / 2 - box.center[1], -box.center[2]));
  return {
    meshes: found.map((o) => ({ geometry: o.geometry, material: Array.isArray(o.material) ? o.material[0] : o.material, matrix: unit.clone().multiply(o.matrixWorld) })),
    wide: [w / h, d / h],
    mats: [...area].sort((p, q) => q[1] - p[1]).map(([mat, sum]) => ({ mat, info: materialInfo(mat as THREE.MeshStandardMaterial), area: sum / (h * h) })),
    first: null,
  };
}

const round = (v: number, k: number) => Math.round(v * k) / k;

export function createObjects({ model, inspector, editor, load }: { model: THREE.Object3D; inspector: Inspector; editor: Editor; load(src: string): Promise<THREE.Object3D> }): Objects {
  const { stock } = inspector;
  const protos = new Map<string, Promise<Proto>>(), here = new Map<number, { o: Added; proto: Proto; group: THREE.Group }>();
  let dead = false;
  const free = (p: Proto) => {
    for (const { geometry, material } of p.meshes) {
      geometry.dispose();
      for (const v of Object.values(material)) if (v instanceof THREE.Texture) v.dispose();
      material.dispose();
    }
  };
  const proto = (src: string): Promise<Proto> => {
    let p = protos.get(src);
    if (!p) {
      p = load(src).then(readObject);
      protos.set(src, p);
      p.then((v) => { if (dead) free(v); }, () => protos.delete(src)); // gagal: percobaan berikutnya mengunduh lagi
    }
    return p;
  };

  const pose = (id: number) => {
    const { o, group } = here.get(id)!, [x, y, z, turn] = o.at;
    group.matrix.makeRotationY(turn).scale(new THREE.Vector3().setScalar(o.height)).setPosition(x, y, z);
    group.updateMatrixWorld(true);
    stock.place(id, undefined);
    stock.renew(id);
  };
  /** Menulis ulang data benda ini di katalog. Katalognya objek baru, supaya panel tahu isinya berubah. */
  const list = (id: number) => {
    const { o, proto: p } = here.get(id)!, c = inspector.catalog, fresh = p.first === null, first = (p.first ??= c.mats.length), at = id - 1;
    const cats = c.cats.includes(ADDED) ? c.cats : [...c.cats, ADDED], cm = (v: number) => round(v * o.height, 1e3) * 100;
    const size = [cm(p.wide[0]), cm(p.wide[1])].sort((u, v) => v - u);
    const kind: Kind = {
      name: o.name, cat: cats.indexOf(ADDED), size: [round(size[0], 10), round(size[1], 10), round(o.height, 1e3) * 100], round: false, shape: "object",
      mats: p.mats.slice(0, MAX_MATS).map((e, i) => [first + i, round(e.area * o.height ** 2, 1e4)]), more: Math.max(0, p.mats.length - MAX_MATS), facts: [], guessed: false,
    };
    const floor = Math.max(0, c.floors.findLastIndex((f) => f.level <= o.at[1] + 0.3)), base = c.floors.length ? Math.max(0, round((o.at[1] - c.floors[floor].level) * 100, 10)) : 0; // halaman sedikit di bawah lantai 1: bukan tertanam
    const old = c.items[at], items = [...c.items], kinds = [...c.kinds], slot = old ? old.kind : kinds.length;
    kinds[slot] = kind;
    items[at] = { id, kind: slot, floor, room: -1, center: [o.at[0], o.at[1] + o.height / 2, o.at[2]], base, facts: [], near: [] };
    const next: Catalog = { ...c, cats, kinds, items, mats: fresh ? [...c.mats, ...p.mats.map((e) => e.info)] : c.mats };
    stock.extend(next, fresh ? p.mats.map((e, i): [THREE.Material, number] => [e.mat, first + i]) : undefined);
  };

  return {
    ready: async (src) => (await proto(src)).wide,
    async add(o) {
      const p = await proto(o.src);
      if (dead) throw new Error("ditutup");
      const id = inspector.catalog.items.length + 1, group = new THREE.Group(); // katalog lama harus sudah tersusun sebelum mesh baru masuk
      group.matrixAutoUpdate = false;
      for (const part of p.meshes) {
        const mesh = new THREE.Mesh(part.geometry, part.material);
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(part.matrix);
        mesh.userData.added = true;
        group.add(mesh);
        stock.add(mesh, id);
      }
      here.set(id, { o: { ...o }, proto: p, group });
      model.add(group);
      pose(id);
      list(id);
      return id;
    },
    at: (id) => here.get(id)!.o.at,
    refit(id, to, edit) {
      const it = here.get(id);
      if (!it) return;
      editor.apply([[id, null]]); // potongan yang dilepas dibuat lagi dari ukuran barunya
      Object.assign(it.o, to);
      pose(id);
      list(id);
      if (edit) editor.apply([[id, edit]]);
    },
    remove(id) {
      const it = here.get(id);
      if (!it) return;
      editor.apply([[id, null]]);
      for (const mesh of [...it.group.children]) stock.drop(mesh as THREE.Mesh);
      it.group.removeFromParent();
      here.delete(id);
      stock.place(id, null);
      const c = inspector.catalog, items = [...c.items];
      items[id - 1] = { ...items[id - 1], gone: true };
      stock.extend({ ...c, items });
    },
    dispose() {
      dead = true;
      for (const p of protos.values()) p.then(free, () => {});
    },
  };
}

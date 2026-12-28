// Mengubah warna dan letak benda di adegan 3D. Benda di model bergabung per bahan supaya ringan digambar, jadi benda
// yang diubah dilepas dulu menjadi mesh sendiri; segitiga aslinya dikosongkan dan dipulihkan saat perubahannya dibatalkan.
// Hitungan murninya ada di edit3d.ts, mode geser di mover3d.ts.
import * as THREE from "three";
import { kindOf } from "./benda3d.ts";
import { matchParts, paintAt, placed, type Edit, type Move, type Paint, type Part, type Swath } from "./edit3d.ts";
import { copyTriangles, type Box, type Inspector } from "./inspect3d.ts";

export type Editor = {
  /** Bagian yang bisa diwarnai sendiri, per benda. */
  parts(ids: number[]): Map<number, Part[]>;
  /** Menyamakan adegan dengan perubahan benda; null = kembali seperti di file desain. */
  apply(patch: [number, Edit | null][]): void;
  /** Memindah saja, dipakai setiap gambar selama benda digeser. */
  move(id: number, v: Move | undefined): void;
  /** Kotak benda di file desain, sebelum dipindah. */
  base(id: number): Box | null;
  dispose(): void;
};

/** Segitiga satu benda di satu mesh. `at` = urutannya di indeks asal; null = seluruh mesh (GLB tanpa data benda). */
type Cut = { mesh: THREE.Mesh; at: number[] | null; corners: number[]; keyAt: number[]; keys: Key[]; tree: unknown };
type Key = Pick<Swath, "key" | "name" | "color" | "image" | "mat">;
type Loose = { cuts: Cut[]; pieces: THREE.Mesh[]; paint: string; base: Box | null };
type Look = THREE.MeshStandardMaterial;

const MAX_KEYS = 256; // warna titik yang bergradasi tidak boleh menjadi ribuan mesh
const GRAY_PX = 1024, HEADROOM = 1.6; // motif boleh sampai 1,6 kali lebih terang dari warna pilihan
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const srgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** Tekstur yang sama tanpa warnanya: rata-ratanya putih, jadi warna pilihan tampil apa adanya dan motifnya tetap ada. */
function grayOf(map: THREE.Texture): THREE.Texture | null {
  const image = map.image as (CanvasImageSource & { width: number; height: number }) | null;
  if (!image?.width || !image.height) return null;
  const k = Math.min(1, GRAY_PX / Math.max(image.width, image.height)), cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(image.width * k));
  cv.height = Math.max(1, Math.round(image.height * k));
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(image, 0, 0, cv.width, cv.height);
    const data = ctx.getImageData(0, 0, cv.width, cv.height), px = data.data, light = new Float32Array(px.length / 4), lin = Array.from({ length: 256 }, (_, i) => linear(i / 255));
    let sum = 0, solid = 0;
    for (let i = 0; i < light.length; i++) {
      const a = px[i * 4 + 3];
      light[i] = lin[px[i * 4]] * 0.2126 + lin[px[i * 4 + 1]] * 0.7152 + lin[px[i * 4 + 2]] * 0.0722;
      sum += light[i] * a;
      solid += a;
    }
    const mean = Math.max(sum / (solid || 1), 0.002);
    for (let i = 0; i < light.length; i++) px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = Math.round(srgb(Math.min(1, light[i] / mean / HEADROOM)) * 255);
    ctx.putImageData(data, 0, 0);
  } catch { return null; }
  const to = map.clone();
  to.source = new THREE.Source(cv);
  to.colorSpace = THREE.SRGBColorSpace;
  to.needsUpdate = true;
  return to;
}

export function createEditor(model: THREE.Object3D, inspector: Inspector): Editor {
  const { stock } = inspector;
  const loose = new Map<number, Loose>();
  const matOf = (mesh: THREE.Mesh) => (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as Look;

  // ---- warna
  const tints = new Map<string, Look>(), grays = new Map<THREE.Texture, THREE.Texture | null>(), extra: THREE.Texture[] = [];
  const tint = (src: Look, [, color, grain]: Paint): Look => {
    const id = `${src.uuid}|${color}|${grain}`;
    let to = tints.get(id);
    if (to) return to;
    to = src.clone();
    // clone() tidak membawa penambal shader cahaya tertanam (bakedLight3d.ts).
    to.onBeforeCompile = src.onBeforeCompile;
    to.customProgramCacheKey = src.customProgramCacheKey;
    to.vertexColors = false;
    to.color.set(color);
    if (src.map) {
      // Tekstur berlubang (kawat anyam, daun) tetap dipakai: lubangnya ada di tekstur itu.
      let gray: THREE.Texture | null | undefined = null;
      if (grain || src.transparent || src.alphaTest > 0) {
        gray = grays.get(src.map);
        if (gray === undefined) { grays.set(src.map, (gray = grayOf(src.map))); if (gray) extra.push(gray); }
      }
      to.map = gray;
      if (gray) to.color.multiplyScalar(HEADROOM);
    }
    tints.set(id, to);
    return to;
  };

  // ---- mencari segitiga satu benda
  const hex = new THREE.Color();
  const keyOf = (mesh: THREE.Mesh, corner: number, byVertex: boolean): Key => {
    const mat = matOf(mesh), color = byVertex ? mesh.geometry.attributes.color : undefined, image = Boolean(mat.map), name = (mat.name ?? "").slice(0, 120);
    hex.copy(mat.color ?? hex.set(0xffffff));
    if (color) hex.setRGB(hex.r * color.getX(corner), hex.g * color.getY(corner), hex.b * color.getZ(corner));
    const shade = `#${hex.getHexString()}`;
    return { key: `${color && !image ? "" : name}|${image ? "tex" : shade}`, name, color: shade, image, mat: stock.material(mat) };
  };
  const scan = (ids: Set<number>): Map<number, Cut[]> => {
    const out = new Map<number, Cut[]>();
    const put = (id: number, cut: Cut) => { const list = out.get(id); if (list) list.push(cut); else out.set(id, [cut]); };
    for (const mesh of stock.meshes) {
      if (mesh.userData.piece) continue;
      const g = mesh.geometry, own = stock.ids(mesh), ix = g.index, n = ix ? ix.count : g.attributes.position.count;
      if (!own) {
        const id = stock.owner(mesh);
        if (ids.has(id)) put(id, { mesh, at: null, corners: [], keyAt: [], keys: [keyOf(mesh, 0, false)], tree: null });
        continue;
      }
      const here = new Map<number, Cut>(), color = g.attributes.color, seen = new Map<string, number>();
      for (let i = 0; i + 2 < n; i += 3) {
        const a = ix ? ix.getX(i) : i, id = own[a];
        if (!id || !ids.has(id)) continue;
        let cut = here.get(id);
        if (!cut) { here.set(id, (cut = { mesh, at: [], corners: [], keyAt: [], keys: [], tree: g.boundsTree ?? null })); put(id, cut); }
        const shade = `${id}|${color ? `${color.getX(a)},${color.getY(a)},${color.getZ(a)}` : ""}`;
        let k = seen.get(shade);
        if (k === undefined) {
          if (cut.keys.length < MAX_KEYS) { k = cut.keys.length; cut.keys.push(keyOf(mesh, a, true)); } else k = MAX_KEYS - 1;
          seen.set(shade, k);
        }
        cut.at!.push(i);
        cut.corners.push(a, ix ? ix.getX(i + 1) : i + 1, ix ? ix.getX(i + 2) : i + 2);
        cut.keyAt.push(k);
      }
    }
    return out;
  };

  const listed = new Map<number, Part[]>();
  const parts: Editor["parts"] = (ids) => {
    const c = inspector.catalog, missing = ids.filter((id) => !listed.has(id)), fresh = scan(new Set(missing.filter((id) => !loose.has(id))));
    const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
    for (const id of missing) {
      const swaths = new Map<string, Swath>();
      for (const cut of loose.get(id)?.cuts ?? fresh.get(id) ?? []) {
        const g = cut.mesh.geometry, pos = g.attributes.position, m = cut.mesh.matrixWorld, whole = !cut.at, n = whole ? (g.index ?? pos).count : cut.corners.length;
        for (let i = 0; i + 2 < n; i += 3) {
          const at = (k: number) => (whole ? g.index?.getX(i + k) ?? i + k : cut.corners[i + k]);
          a.fromBufferAttribute(pos, at(0)).applyMatrix4(m);
          b.fromBufferAttribute(pos, at(1)).applyMatrix4(m).sub(a);
          d.fromBufferAttribute(pos, at(2)).applyMatrix4(m).sub(a);
          const key = cut.keys[whole ? 0 : cut.keyAt[i / 3]], area = b.cross(d).length() / 2, had = swaths.get(key.key);
          if (had) had.area += area; else swaths.set(key.key, { ...key, area });
        }
      }
      listed.set(id, matchParts([...swaths.values()], kindOf(c, id), c.mats));
    }
    return new Map(ids.map((id) => [id, listed.get(id)!]));
  };

  // ---- melepas dan memulihkan
  const mine = new Set<THREE.BufferGeometry>();
  /** Indeks yang boleh diubah: milik geometri ini sendiri. */
  const indexOf = (g: THREE.BufferGeometry): THREE.BufferAttribute => {
    if (!mine.has(g)) {
      mine.add(g);
      const ix = g.index, n = g.attributes.position.count;
      if (!ix) g.setIndex(Array.from({ length: n }, (_, i) => i));
      else if (stock.meshes.some((o) => o.geometry !== g && o.geometry.index === ix)) g.setIndex(ix.clone());
    }
    return g.index!;
  };
  const loosen = (ids: number[]) => {
    const fresh = ids.filter((id) => !loose.has(id));
    if (!fresh.length) return;
    inspector.measure(fresh); // kotak aslinya dihitung sebelum bendanya dilepas
    const found = scan(new Set(fresh));
    for (const id of fresh) {
      const cuts = found.get(id) ?? [];
      loose.set(id, { cuts, pieces: [], paint: "?", base: inspector.box(id) });
      for (const cut of cuts) {
        if (!cut.at) { cut.mesh.layers.mask = 0; stock.own(cut.mesh, 0); continue; }
        const ix = indexOf(cut.mesh.geometry), own = stock.ids(cut.mesh)!;
        cut.at.forEach((i, t) => { for (let k = 0; k < 3; k++) { ix.setX(i + k, cut.corners[t * 3]); own[cut.corners[t * 3 + k]] = 0; } });
        ix.needsUpdate = true;
      }
    }
  };
  /** Warna yang digeser-geser di pemilih warna meninggalkan bahan yang tidak dipakai lagi. */
  const prune = () => {
    if (tints.size < 200) return;
    const used = new Set([...loose.values()].flatMap((it) => it.pieces.map((o) => o.material)));
    for (const [id, mat] of tints) if (!used.has(mat)) { mat.dispose(); tints.delete(id); }
  };
  const strip = (it: Loose) => {
    for (const o of it.pieces) {
      o.removeFromParent();
      stock.drop(o);
      if (o.userData.own) o.geometry.dispose();
    }
    it.pieces = [];
  };
  const release = (id: number, refit: Set<THREE.BufferGeometry>) => {
    const it = loose.get(id);
    if (!it) return;
    strip(it);
    loose.delete(id);
    for (const cut of it.cuts) {
      if (!cut.at) { cut.mesh.layers.enable(0); stock.own(cut.mesh, id); continue; }
      const g = cut.mesh.geometry, ix = indexOf(g), own = stock.ids(cut.mesh)!;
      cut.at.forEach((i, t) => { for (let k = 0; k < 3; k++) { const v = cut.corners[t * 3 + k]; ix.setX(i + k, v); own[v] = id; } });
      ix.needsUpdate = true;
      if (g.boundsTree && g.boundsTree !== cut.tree) refit.add(g); // dibangun saat segitiga ini kosong
    }
    stock.place(id, it.base);
  };
  const dress = (id: number, it: Loose, paint: Paint[] | undefined) => {
    const now = JSON.stringify(paint ?? []);
    if (it.paint === now) return;
    it.paint = now;
    strip(it);
    for (const cut of it.cuts) {
      const src = matOf(cut.mesh), looks = cut.keys.map((k) => { const p = paintAt(paint, k.key); return p ? tint(src, p) : src; });
      const groups = new Map<Look, number[]>();
      if (!cut.at) groups.set(looks[0], []);
      else cut.keyAt.forEach((k, t) => {
        const list = groups.get(looks[k]) ?? [];
        list.push(cut.corners[t * 3], cut.corners[t * 3 + 1], cut.corners[t * 3 + 2]);
        groups.set(looks[k], list);
      });
      for (const [look, corners] of groups) {
        const o = new THREE.Mesh(cut.at ? copyTriangles(cut.mesh.geometry, corners) : cut.mesh.geometry, look);
        o.userData = { piece: id, own: cut.at !== null };
        o.matrixAutoUpdate = false;
        o.renderOrder = cut.mesh.renderOrder;
        o.castShadow = cut.mesh.castShadow;
        o.receiveShadow = cut.mesh.receiveShadow;
        cut.mesh.add(o); // ikut mesh asalnya, jadi daun pintu yang dicat tetap berayun
        stock.add(o, id);
        it.pieces.push(o);
      }
    }
  };

  // ---- letak
  const world = new THREE.Matrix4(), step = new THREE.Matrix4(), back = new THREE.Matrix4();
  const pose = (id: number, it: Loose, v: Move | undefined) => {
    if (v && it.base) {
      const [x, y, z] = it.base.center;
      world.makeTranslation(x + v[0], y + v[1], z + v[2]).multiply(step.makeRotationY(v[3])).multiply(step.makeTranslation(-x, -y, -z));
    }
    for (const o of it.pieces) {
      const from = o.parent!;
      if (v && it.base) o.matrix.copy(back.copy(from.matrixWorld).invert()).multiply(world).multiply(from.matrixWorld);
      else o.matrix.identity();
      o.matrixWorldNeedsUpdate = true;
      o.updateMatrixWorld(true);
    }
    if (it.base) stock.place(id, placed(it.base, v));
  };

  model.updateMatrixWorld(true);
  return {
    parts,
    apply(patch) {
      const max = inspector.catalog.items.length, list = patch.filter(([id]) => id >= 1 && id <= max), refit = new Set<THREE.BufferGeometry>();
      loosen(list.flatMap(([id, e]) => (e ? [id] : [])));
      for (const [id, e] of list) {
        if (!e) release(id, refit);
        else {
          const it = loose.get(id)!;
          dress(id, it, e.paint);
          pose(id, it, e.move);
        }
        stock.renew(id);
      }
      for (const g of refit) g.boundsTree?.refit();
      prune();
    },
    move(id, v) {
      loosen([id]);
      const it = loose.get(id)!;
      if (it.paint === "?") dress(id, it, undefined);
      pose(id, it, v);
    },
    base: (id) => loose.get(id)?.base ?? inspector.box(id),
    dispose() {
      for (const mat of tints.values()) mat.dispose();
      for (const map of extra) map.dispose();
    },
  };
}

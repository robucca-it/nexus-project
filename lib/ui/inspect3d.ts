// Memilih benda di model 3D: sinar dari titik yang diketuk, sorotan, kotak ukuran, pratinjau satu benda, dan alat ukur.
// Datanya (nama, bahan, letak) ada di benda3d.ts. Dipakai modelScene3d.ts untuk mode putar dan Tur 3D.
import * as THREE from "three";
import { acceleratedRaycast } from "three-mesh-bvh";
import { m } from "../i18n.ts";
import { measure, readCatalog, turnedBox, type Catalog, type Item, type Kind, type Material, type Span } from "./benda3d.ts";

export type Box = NonNullable<ReturnType<typeof turnedBox>>;
/** Tulisan ukuran di tepi kotak: panjang, lebar, tinggi benda yang sedang dipilih. */
export type Labels = [string | null, string | null, string | null];
export type Inspector = {
  readonly catalog: Catalog;
  readonly floors: Catalog["floors"];
  /** Benda di bawah satu titik layar (-1..1), dari yang terdepan. `point` = titik kena pertama. */
  pick(x: number, y: number): { ids: number[]; point: THREE.Vector3 } | null;
  /** Menyorot satu benda beserta kotak ukurannya, dan benda lain dengan warna kedua. `bare` = hanya garis tepinya, supaya warna bendanya terlihat. */
  mark(id: number | null, others?: number[], labels?: Labels, bare?: boolean): void;
  box(id: number): Box | null;
  /** Menghitung kotak banyak benda sekaligus. */
  measure(ids: number[]): void;
  /** Benar bila benda ini terlihat dari satu titik, tidak tertutup benda lain. */
  sees(from: THREE.Vector3, id: number): boolean;
  /** Menggambar satu benda saja ke kanvas panel. Memakai renderer yang sama, jadi gambar utama harus digambar ulang sesudahnya. */
  preview(id: number, out: HTMLCanvasElement, yaw: number, pitch: number): void;
  /** Alat ukur: titik ketiga memulai pengukuran baru. */
  addPoint(p: THREE.Vector3, label: (s: Span) => string): Span | null;
  clearPoints(): void;
  readonly stock: Stock;
  dispose(): void;
};
/** Mesh dan nomor benda di adegan. editor3d.ts memakainya untuk melepas benda yang diubah menjadi mesh sendiri. */
export type Stock = {
  readonly meshes: readonly THREE.Mesh[];
  /** Nomor benda per titik; null = GLB tanpa data benda, satu mesh milik satu benda (`owner`). */
  ids(mesh: THREE.Mesh): Uint16Array | null;
  owner(mesh: THREE.Mesh): number;
  /** Mengganti pemilik satu mesh di GLB tanpa data benda; 0 = tidak dihitung lagi. */
  own(mesh: THREE.Mesh, id: number): void;
  /** Nomor bahan di katalog untuk GLB tanpa data benda. */
  material(mat: THREE.Material): number | undefined;
  /** Seluruh mesh ini milik satu benda. */
  add(mesh: THREE.Mesh, id: number): void;
  drop(mesh: THREE.Mesh): void;
  /** Kotak baru setelah benda dipindah. undefined = dihitung ulang dari geometrinya. */
  place(id: number, box: Box | null | undefined): void;
  /** Katalog baru setelah benda ditambah, diubah ukurannya, atau dihapus (added3d.ts), beserta nomor bahan yang dibawanya. */
  extend(next: Catalog, mats?: Iterable<[THREE.Material, number]>): void;
  /** Pratinjau benda ini digambar ulang dari awal. */
  renew(id: number): void;
  /** Benda pertama yang kena sinar dan memenuhi `ok`. Nomor 0 = bagian model yang bukan benda. */
  probe(from: THREE.Vector3, dir: THREE.Vector3, far: number, ok: (id: number, at: THREE.Vector3) => boolean): { id: number; distance: number; point: THREE.Vector3 } | null;
};
type Ctx = { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; model: THREE.Object3D };

const MAIN = 0x1f8bff, OTHER = 0xffa51f, RULE = 0xff3d71;
const MAX_BEHIND = 8;

// ---- katalog untuk GLB tanpa data benda

export const VAGUE = /^(mesh|node|object|obj|group|grup|scene|root|world|component|komponen|composant|geom3d|geometry|material|primitive|default|untitled|sketchup|model|instance|empty|null|cube|plane)?[\s_#.\-]*\d*$/i;
export const clean = (name: string) => name.replace(/[_.#\-\s]*\d+$/, "").replace(/_/g, " ").trim();
const named = (o: THREE.Object3D) => o.name.length > 1 && /\p{L}/u.test(o.name) && !VAGUE.test(o.name);

/** Menyusun katalog dari nama komponen di berkas: satu komponen bernama = satu benda. */
export function sceneCatalog(model: THREE.Object3D): { catalog: Catalog; ids: Map<THREE.Mesh, number>; mats: Map<THREE.Material, number> } {
  model.updateMatrixWorld(true);
  const owners = new Map<THREE.Object3D, THREE.Mesh[]>();
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!pickable(mesh)) return;
    // Satu mesh dengan beberapa bahan dipecah GLTFLoader menjadi beberapa anak. Hanya simpul asli yang punya userData.name.
    const up = mesh.parent;
    let owner: THREE.Object3D = up && up !== model && !mesh.userData.name && (up.userData.name || (up.name && mesh.name.startsWith(up.name))) ? up : mesh;
    for (let p: THREE.Object3D | null = owner; p && p !== model; p = p.parent) if (named(p)) { owner = p; break; }
    const list = owners.get(owner);
    if (list) list.push(mesh); else owners.set(owner, [mesh]);
  });
  const mats: Material[] = [], matAt = new Map<THREE.Material, number>(), kinds: Kind[] = [], kindAt = new Map<string, number>(), items: Item[] = [], ids = new Map<THREE.Mesh, number>();
  const unnamed = m("Benda tanpa nama", "Unnamed object"), bare = m("Bahan tanpa nama", "Unnamed material");
  const floor = new THREE.Box3().setFromObject(model).min.y, box = new THREE.Box3(), one = new THREE.Box3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const turn = new THREE.Matrix4(), rel = new THREE.Matrix4(), spin = new THREE.Quaternion();
  for (const [owner, meshes] of owners) {
    // Diukur searah bendanya sendiri, supaya meja yang sama tidak berbeda ukuran hanya karena diputar.
    owner.getWorldQuaternion(spin);
    a.set(1, 0, 0).applyQuaternion(spin);
    if (Math.hypot(a.x, a.z) < 0.1) a.set(0, 0, 1).applyQuaternion(spin);
    const yaw = Math.atan2(-a.z, a.x);
    turn.makeRotationY(-yaw);
    box.makeEmpty();
    const area = new Map<number, number>();
    for (const mesh of meshes) {
      const g = mesh.geometry, pos = g.attributes.position, ix = g.index, mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
      if (!g.boundingBox) g.computeBoundingBox();
      box.union(one.copy(g.boundingBox!).applyMatrix4(rel.multiplyMatrices(turn, mesh.matrixWorld)));
      let at = matAt.get(mat);
      if (at === undefined) {
        at = mats.length;
        matAt.set(mat, at);
        const label = mat.name && !VAGUE.test(mat.name) ? clean(mat.name) : "";
        mats.push({ name: label || bare, color: `#${(mat.color ?? new THREE.Color(1, 1, 1)).getHexString()}`, opacity: mat.opacity < 0.95 ? mat.opacity : undefined });
      }
      let sum = 0;
      const n = ix ? ix.count : pos.count, v = (i: number, to: THREE.Vector3) => to.fromBufferAttribute(pos, ix ? ix.getX(i) : i).applyMatrix4(mesh.matrixWorld);
      for (let i = 0; i + 2 < n; i += 3) { v(i, a); v(i + 1, b).sub(a); v(i + 2, c).sub(a); sum += b.cross(c).length() / 2; }
      area.set(at, (area.get(at) ?? 0) + sum);
    }
    const s = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3()).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw), cm = (v: number) => Math.round(v * 1000) / 10;
    const name = (named(owner) && clean(owner.name)) || unnamed, flat = [cm(s.x), cm(s.z)].sort((p, q) => q - p);
    const used = [...area].sort((p, q) => q[1] - p[1]), top = used.slice(0, 8);
    const key = [name, ...flat, cm(s.y), ...top.map(([i]) => i)].join("|");
    let kind = kindAt.get(key);
    if (kind === undefined) {
      kind = kinds.length;
      kindAt.set(key, kind);
      kinds.push({ name, cat: 0, size: [flat[0], flat[1], cm(s.y)], round: false, shape: "object", mats: top.map(([i, v]) => [i, Math.round(v * 1e4) / 1e4]), more: used.length - top.length, facts: [], guessed: false });
    }
    const id = items.length + 1;
    items.push({ id, kind, floor: 0, room: -1, center: [mid.x, mid.y, mid.z], base: cm(box.min.y - floor), facts: [], near: [] });
    for (const mesh of meshes) ids.set(mesh, id);
  }
  return { catalog: { cats: [m("Semua benda", "All objects")], floors: [], rooms: [], mats, kinds, items, seats: [], rough: true }, ids, mats: matAt };
}

// ---- geometri

export const pickable = (o: THREE.Object3D): o is THREE.Mesh => {
  const mesh = o as THREE.Mesh;
  return mesh.isMesh && !(mesh as THREE.InstancedMesh).isInstancedMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh && Boolean(mesh.geometry?.attributes.position);
};

/** Menyalin segitiga tertentu menjadi geometri sendiri. `corners` = nomor titik asal, tiga per segitiga. */
export function copyTriangles(g: THREE.BufferGeometry, corners: ArrayLike<number>, names = Object.keys(g.attributes)): THREE.BufferGeometry {
  const map = new Map<number, number>(), from: number[] = [], index: number[] = [];
  for (let i = 0; i < corners.length; i++) {
    let to = map.get(corners[i]);
    if (to === undefined) { to = from.length; map.set(corners[i], to); from.push(corners[i]); }
    index.push(to);
  }
  const out = new THREE.BufferGeometry();
  for (const name of names) {
    const a = g.attributes[name];
    if (!a) continue;
    const src = a.array as Float32Array, inter = a as THREE.InterleavedBufferAttribute;
    const step = inter.isInterleavedBufferAttribute ? inter.data.stride : a.itemSize, off = inter.isInterleavedBufferAttribute ? inter.offset : 0;
    const to = new (src.constructor as Float32ArrayConstructor)(from.length * a.itemSize);
    from.forEach((v, i) => { for (let k = 0; k < a.itemSize; k++) to[i * a.itemSize + k] = src[v * step + off + k]; });
    out.setAttribute(name, new THREE.BufferAttribute(to, a.itemSize, a.normalized));
  }
  out.setIndex(index);
  return out;
}
/** Segitiga milik benda tertentu; tanpa `keep` = seluruh mesh. `full` = beserta normal, tekstur, dan warna titik. */
function part(mesh: THREE.Mesh, keep: ((vertex: number) => boolean) | null, full: boolean): THREE.BufferGeometry | null {
  const g = mesh.geometry, ix = g.index, n = ix ? ix.count : g.attributes.position.count, corners: number[] = [], names = full ? ["position", "normal", "uv", "color"] : ["position"];
  const used = names.flatMap((name) => (g.attributes[name] ? [[name, g.attributes[name]] as const] : []));
  if (!keep && !used.some(([, a]) => (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute)) {
    // Angkanya dipakai bersama tanpa disalin; pembungkusnya baru, supaya membuang salinan ini tidak membuang milik aslinya di kartu grafis.
    const out = new THREE.BufferGeometry();
    for (const [name, a] of used) out.setAttribute(name, new THREE.BufferAttribute(a.array, a.itemSize, a.normalized));
    if (ix) out.setIndex(new THREE.BufferAttribute(ix.array, 1));
    return n ? out : null;
  }
  for (let i = 0; i + 2 < n; i += 3) if (!keep || keep(ix ? ix.getX(i) : i)) for (let k = 0; k < 3; k++) corners.push(ix ? ix.getX(i + k) : i + k);
  return corners.length ? copyTriangles(g, corners, names) : null;
}

// ---- tulisan di dalam adegan

const LABEL_PX = 26;
function tag(text: string): THREE.Sprite {
  const cv = document.createElement("canvas"), g = cv.getContext("2d")!, k = 3, font = `600 ${13 * k}px system-ui, -apple-system, sans-serif`;
  g.font = font;
  const w = Math.ceil(g.measureText(text).width) + 18 * k, h = LABEL_PX * k;
  cv.width = w;
  cv.height = h;
  g.font = font;
  g.fillStyle = "rgba(17,17,17,.88)";
  g.beginPath();
  g.roundRect(0, 0, w, h, h / 2);
  g.fill();
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, w / 2, h / 2 + k);
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, depthWrite: false, sizeAttenuation: false, toneMapped: false, fog: false, clippingPlanes: [] }));
  s.userData.px = [w / k, h / k];
  s.renderOrder = 1002;
  return s;
}
const dropTag = (s: THREE.Sprite) => { s.removeFromParent(); s.material.map?.dispose(); s.material.dispose(); };

export function createInspector({ renderer, scene, camera, model }: Ctx): Inspector {
  // Nomor benda per titik dilepas dari geometri supaya tidak ikut dikirim ke kartu grafis.
  const perVertex = new Map<THREE.BufferGeometry, Uint16Array>();
  let extras: unknown = null;
  const meshes: THREE.Mesh[] = [];
  model.traverse((o) => {
    if (!extras && o.userData.benda) extras = o.userData;
    if (!pickable(o)) return;
    meshes.push(o);
    const a = o.geometry.attributes._objek;
    if (a && !perVertex.has(o.geometry)) {
      const ids = new Uint16Array(a.count);
      for (let i = 0; i < a.count; i++) ids[i] = a.getX(i);
      perVertex.set(o.geometry, ids);
      o.geometry.deleteAttribute("_objek");
    }
  });
  const read = perVertex.size ? readCatalog(extras) : null;
  let made: ReturnType<typeof sceneCatalog> | null = null;
  const own = () => (made ??= sceneCatalog(model)); // dihitung saat pertama kali dibutuhkan
  let grown: Catalog | null = null;
  const grownMats = new Map<THREE.Material, number>();
  const catalog = () => grown ?? read ?? own().catalog;
  const solo = new Map<THREE.Mesh, number>(); // mesh yang ditambahkan ke adegan dan seluruhnya milik satu benda
  const idsOf = (mesh: THREE.Mesh) => (read && !solo.has(mesh) ? perVertex.get(mesh.geometry) ?? null : null);
  const ownerOf = (mesh: THREE.Mesh): number => solo.get(mesh) ?? (read ? 0 : own().ids.get(mesh) ?? 0);
  const idAt = (mesh: THREE.Mesh, vertex: number): number => { const ids = idsOf(mesh); return ids ? ids[vertex] ?? 0 : ownerOf(mesh); };

  const pieces = (want: Set<number>, full: boolean): { mesh: THREE.Mesh; geometry: THREE.BufferGeometry }[] => meshes.flatMap((mesh) => {
    const ids = idsOf(mesh);
    if (!ids && !want.has(ownerOf(mesh))) return [];
    const geometry = part(mesh, ids && ((v) => want.has(ids[v])), full);
    return geometry ? [{ mesh, geometry }] : [];
  });
  /** Titik benda di ruang adegan, dikelompokkan per benda. */
  const cloud = (want: Set<number>): Map<number, number[]> => {
    const out = new Map<number, number[]>(), v = new THREE.Vector3();
    for (const mesh of meshes) {
      const pos = mesh.geometry.attributes.position, ids = idsOf(mesh), whole = ids ? 0 : ownerOf(mesh);
      if (!ids && !want.has(whole)) continue;
      mesh.updateWorldMatrix(true, false);
      for (let i = 0; i < pos.count; i++) {
        const id = ids ? ids[i] : whole;
        if (!want.has(id)) continue;
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        const list = out.get(id);
        if (list) list.push(v.x, v.y, v.z); else out.set(id, [v.x, v.y, v.z]);
      }
    }
    return out;
  };

  // ---- memilih
  const ray = new THREE.Raycaster();
  /** Semua yang dilewati sinar, dari yang terdekat. Bagian yang terpotong tidak terlihat, jadi tidak dihitung. */
  const along = (): THREE.Intersection[] => {
    const hits: THREE.Intersection[] = [];
    for (const mesh of meshes) if (mesh.visible && mesh.layers.mask) acceleratedRaycast.call(mesh, ray, hits);
    return hits.filter((h) => renderer.clippingPlanes.every((p) => p.distanceToPoint(h.point) >= 0)).sort((p, q) => p.distance - q.distance);
  };
  const pick: Inspector["pick"] = (x, y) => {
    camera.updateMatrixWorld();
    ray.setFromCamera(new THREE.Vector2(x, y), camera);
    const ids: number[] = [];
    let point: THREE.Vector3 | null = null;
    for (const h of along()) {
      point ??= h.point.clone();
      const id = h.face ? idAt(h.object as THREE.Mesh, h.face.a) : 0;
      if (id && !ids.includes(id)) ids.push(id);
      if (ids.length >= MAX_BEHIND) break;
    }
    return point && { ids, point };
  };
  const sees: Inspector["sees"] = (from, id) => {
    const b = boxOf(id);
    if (!b) return true;
    const to = new THREE.Vector3().fromArray(b.center).sub(from), far = to.length();
    ray.set(from, to.divideScalar(far || 1));
    const h = along()[0];
    return !h?.face || h.distance >= far || idAt(h.object as THREE.Mesh, h.face.a) === id;
  };

  // ---- sorotan
  const marks = new THREE.Group(), rules = new THREE.Group();
  marks.name = "sorotan";
  rules.name = "ukuran";
  const paint = (color: number, opacity: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false, fog: false });
  const line = (color: number, opacity: number, depthTest: boolean) => new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest, depthWrite: false, toneMapped: false, fog: false });
  const fill = { main: paint(MAIN, 0.4), other: paint(OTHER, 0.42) };
  const edge = { main: line(MAIN, 1, true), mainGhost: line(MAIN, 0.45, false), other: line(OTHER, 0.95, true), otherGhost: line(OTHER, 0.4, false), rule: line(RULE, 1, false), leg: line(RULE, 0.5, false) };
  const boxes = new Map<number, Box | null>();
  const EDGES = [0, 1, 1, 3, 3, 2, 2, 0, 4, 5, 5, 7, 7, 6, 6, 4, 0, 4, 1, 5, 2, 6, 3, 7];
  const UP = new THREE.Vector3(0, 1, 0), v3 = new THREE.Vector3();
  const corner = (b: Box, i: number, out: THREE.Vector3) => {
    out.set(((i & 1) - 0.5) * b.size[0], (((i >> 2) & 1) - 0.5) * b.size[1], (((i >> 1) & 1) - 0.5) * b.size[2]);
    return out.applyAxisAngle(UP, b.angle).add(v3.fromArray(b.center));
  };
  const frame = (list: Box[], mats: THREE.LineBasicMaterial[]) => {
    const at: number[] = [], p = new THREE.Vector3();
    for (const b of list) for (const e of EDGES) { corner(b, e, p); at.push(p.x, p.y, p.z); }
    if (!at.length) return;
    const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
    for (const mat of mats) { const l = new THREE.LineSegments(g, mat); l.renderOrder = 1001; marks.add(l); }
  };
  const measureBoxes = (ids: number[]) => {
    const missing = new Set(ids.filter((id) => !boxes.has(id)));
    if (!missing.size) return;
    const pts = cloud(missing);
    for (const id of missing) boxes.set(id, turnedBox(pts.get(id) ?? []));
  };
  const boxOf = (id: number) => { measureBoxes([id]); return boxes.get(id) ?? null; };
  let tags: { sprite: THREE.Sprite; axis: 0 | 1 | 2 }[] = [], tagged: Box | null = null, ruler: THREE.Sprite | null = null;
  const wipe = (g: THREE.Group) => { for (const o of [...g.children]) { o.removeFromParent(); (o as THREE.Mesh).geometry?.dispose(); } };
  const mark: Inspector["mark"] = (id, others = [], labels, bare = false) => {
    for (const t of tags) dropTag(t.sprite);
    tags = [];
    tagged = null;
    wipe(marks);
    const rest = others.filter((o) => o !== id);
    // Pintu yang terbuka membawa sorotannya: letaknya diambil dari mesh aslinya setiap kali digambar.
    const cover = (want: Set<number>, mat: THREE.Material) => {
      if (bare) return;
      for (const p of pieces(want, false)) {
        const o = new THREE.Mesh(p.geometry, mat);
        o.matrixAutoUpdate = o.matrixWorldAutoUpdate = false;
        o.frustumCulled = false;
        o.renderOrder = 1000;
        o.onBeforeRender = () => { o.matrixWorld.copy(p.mesh.matrixWorld); };
        marks.add(o);
      }
    };
    const ids = id ? [id, ...rest] : rest;
    if (!ids.length) return;
    measureBoxes(ids);
    if (rest.length) {
      cover(new Set(rest), fill.other);
      frame(rest.flatMap((o) => boxes.get(o) ?? []), [edge.other, edge.otherGhost]);
    }
    if (!id) return;
    cover(new Set([id]), fill.main);
    const b = boxes.get(id);
    if (!b) return;
    frame([b], [edge.main, edge.mainGhost]);
    if (!labels) return;
    tagged = b;
    const long: 0 | 2 = b.size[0] >= b.size[2] ? 0 : 2; // sisi mendatar terpanjang memakai angka panjang
    const by: [string | null, 0 | 1 | 2][] = [[labels[0], long], [labels[1], long === 0 ? 2 : 0], [labels[2], 1]];
    for (const [text, axis] of by) if (text && b.size[axis] > 0.01) { const sprite = tag(text); marks.add(sprite); tags.push({ sprite, axis }); }
  };

  // Tulisan selalu di tepi kotak yang menghadap kamera, dengan ukuran tetap di layar.
  const local = new THREE.Vector3();
  const size = (s: THREE.Sprite) => {
    const px = s.userData.px as [number, number], k = (2 * Math.tan((camera.fov * Math.PI) / 360)) / (renderer.domElement.clientHeight || 1);
    s.scale.set(px[0] * k, px[1] * k, 1);
    s.updateMatrixWorld();
  };
  const before = scene.onBeforeRender;
  scene.onBeforeRender = () => {
    if (tagged) {
      const b = tagged, [hx, hy, hz] = b.size.map((n) => n / 2);
      local.setFromMatrixPosition(camera.matrixWorld).sub(v3.fromArray(b.center)).applyAxisAngle(UP, -b.angle);
      const sx = Math.sign(local.x) || 1, sz = Math.sign(local.z) || 1, y = local.y < -hy ? hy : -hy;
      for (const { sprite, axis } of tags) {
        // Lebar ditulis di tepi seberang panjang supaya kedua tulisan tidak bertumpuk pada benda kecil.
        if (axis === 0) sprite.position.set(0, y, sz * hz);
        else if (axis === 2) sprite.position.set(sx * hx, -y, 0);
        else if (Math.abs(local.x) / (hx || 1) > Math.abs(local.z) / (hz || 1)) sprite.position.set(sx * hx, 0, -sz * hz);
        else sprite.position.set(-sx * hx, 0, sz * hz);
        sprite.position.applyAxisAngle(UP, b.angle).add(v3.fromArray(b.center));
        size(sprite);
      }
    }
    if (ruler) size(ruler);
    for (const o of rules.children) if (o.userData.dot) {
      o.scale.setScalar(o.position.distanceTo(v3.setFromMatrixPosition(camera.matrixWorld)) * Math.tan((camera.fov * Math.PI) / 360) * 0.012);
      o.updateMatrixWorld();
    }
  };
  scene.add(marks, rules);

  // ---- alat ukur
  let points: THREE.Vector3[] = [];
  const dotMat = new THREE.MeshBasicMaterial({ color: RULE, depthTest: false, depthWrite: false, transparent: true, toneMapped: false, fog: false });
  const clearPoints = () => { points = []; if (ruler) dropTag(ruler); ruler = null; wipe(rules); };
  const addPoint: Inspector["addPoint"] = (p, label) => {
    if (points.length === 2) clearPoints();
    points.push(p.clone());
    const dot = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), dotMat);
    dot.position.copy(p);
    dot.userData.dot = true;
    dot.renderOrder = 1001;
    rules.add(dot);
    if (points.length < 2) return null;
    const [a, b] = points, s = measure(a.toArray(), b.toArray());
    const draw = (list: THREE.Vector3[], mat: THREE.Material) => { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(list), mat); l.renderOrder = 1000; l.frustumCulled = false; rules.add(l); };
    draw([a, b], edge.rule);
    if (s.rise > 3 && s.flat > 3) { const low = a.y < b.y ? a : b, high = low === a ? b : a; draw([low, new THREE.Vector3(high.x, low.y, high.z), high], edge.leg); }
    ruler = tag(label(s));
    ruler.position.copy(a).add(b).multiplyScalar(0.5);
    rules.add(ruler);
    return s;
  };

  // ---- pratinjau satu benda di panel
  const studio = new THREE.Scene(), eye = new THREE.PerspectiveCamera(28, 1, 0.01, 100), key = new THREE.DirectionalLight(0xffffff, 1.6), stand = new THREE.Group();
  studio.add(stand, key, key.target, new THREE.HemisphereLight(0xffffff, 0xb4b4b4, 2));
  const looks = new Map<THREE.Material, THREE.Material>();
  // Bahan asli tanpa cahaya dan pantulan ruangannya, supaya warnanya sama dengan yang tertulis di panel.
  const look = (src: THREE.MeshStandardMaterial): THREE.Material => {
    let to = looks.get(src);
    if (!to) {
      to = src.isMeshStandardMaterial
        ? new THREE.MeshStandardMaterial({ map: src.map, color: src.color, vertexColors: src.vertexColors, roughness: Math.max(src.roughness, 0.8), metalness: 0, transparent: src.transparent, opacity: src.opacity, alphaTest: src.alphaTest, emissive: src.emissive, emissiveIntensity: src.emissiveIntensity, side: THREE.DoubleSide })
        : src;
      looks.set(src, to);
    }
    return to;
  };
  let shown = 0, reach = 1, front = 0;
  const preview: Inspector["preview"] = (id, out, yaw, pitch) => {
    const cv = renderer.domElement, ctx = out.getContext("2d");
    if (!ctx || !cv.width || !cv.height || !out.width || !out.height) return;
    if (shown !== id) {
      wipe(stand);
      shown = id;
      const all = new THREE.Box3();
      for (const p of pieces(new Set([id]), true)) {
        const src = (Array.isArray(p.mesh.material) ? p.mesh.material[0] : p.mesh.material) as THREE.MeshStandardMaterial;
        const o = new THREE.Mesh(p.geometry, look(src));
        o.matrixAutoUpdate = false;
        o.matrix.copy(p.mesh.matrixWorld);
        stand.add(o);
        all.union(new THREE.Box3().setFromBufferAttribute(p.geometry.attributes.position as THREE.BufferAttribute).applyMatrix4(o.matrix));
      }
      const b = all.getBoundingSphere(new THREE.Sphere());
      stand.position.copy(b.center).negate();
      reach = Math.max(b.radius, 0.01);
      // Sisi terlebar yang menghadap kamera menjadi bagian depan pratinjau.
      const box = boxOf(id);
      front = box ? box.angle + (box.size[0] >= box.size[2] ? 0 : Math.PI / 2) : 0;
      if (Math.cos(front - Math.atan2(camera.position.x - b.center.x, camera.position.z - b.center.z)) < 0) front += Math.PI;
    }
    yaw += front;
    const w = Math.min(out.width, cv.width), h = Math.min(out.height, cv.height), dpr = renderer.getPixelRatio();
    eye.aspect = w / h;
    const dist = (reach / Math.sin((eye.fov * Math.PI) / 360)) * Math.max(1, 1 / eye.aspect) * 0.96;
    eye.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(dist);
    eye.near = Math.max(dist - reach * 1.2, dist / 100);
    eye.far = dist + reach * 1.2;
    eye.lookAt(0, 0, 0);
    eye.updateProjectionMatrix();
    key.position.copy(eye.position).applyAxisAngle(UP, 0.7).setY(Math.abs(eye.position.y) + dist * 0.6);
    const keep = { planes: renderer.clippingPlanes, tone: renderer.toneMapping, view: renderer.getViewport(new THREE.Vector4()) };
    renderer.clippingPlanes = [];
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setViewport(0, 0, w / dpr, h / dpr);
    renderer.render(studio, eye);
    ctx.clearRect(0, 0, out.width, out.height);
    ctx.drawImage(cv, 0, cv.height - h, w, h, 0, 0, out.width, out.height);
    renderer.setViewport(keep.view);
    renderer.clippingPlanes = keep.planes;
    renderer.toneMapping = keep.tone;
  };

  const stock: Stock = {
    meshes,
    ids: idsOf,
    owner: ownerOf,
    own(mesh, id) { if (solo.has(mesh)) solo.set(mesh, id); else if (id) own().ids.set(mesh, id); else own().ids.delete(mesh); },
    material: (mat) => grownMats.get(mat) ?? (read ? undefined : own().mats.get(mat)),
    add(mesh, id) { meshes.push(mesh); solo.set(mesh, id); },
    drop(mesh) {
      const at = meshes.indexOf(mesh);
      if (at >= 0) meshes.splice(at, 1);
      solo.delete(mesh);
    },
    place(id, box) { if (box === undefined) boxes.delete(id); else boxes.set(id, box); },
    extend(next, mats) { grown = next; for (const [mat, i] of mats ?? []) grownMats.set(mat, i); },
    renew(id) { if (shown === id) shown = 0; },
    probe(from, dir, far, ok) {
      ray.set(from, dir);
      ray.far = far;
      const hits = along();
      ray.far = Infinity;
      for (const h of hits) {
        const id = h.face ? idAt(h.object as THREE.Mesh, h.face.a) : 0;
        if (ok(id, h.point)) return { id, distance: h.distance, point: h.point };
      }
      return null;
    },
  };

  return {
    get catalog() { return catalog(); },
    floors: read?.floors ?? [],
    stock,
    pick,
    mark,
    box: boxOf,
    measure: measureBoxes,
    sees,
    preview,
    addPoint,
    clearPoints,
    dispose() {
      mark(null);
      clearPoints();
      wipe(stand);
      scene.onBeforeRender = before;
      scene.remove(marks, rules);
      for (const x of [...Object.values(fill), ...Object.values(edge), dotMat]) x.dispose();
      for (const [src, to] of looks) if (to !== src) to.dispose();
    },
  };
}

/** Ketukan singkat tanpa geseran, jari atau mouse. `at` = titik di elemen, sudah memperhitungkan layar yang diputar. */
export function onTap(el: HTMLElement, where: (e: PointerEvent) => { x: number; y: number; w: number; h: number }, tap: (at: { x: number; y: number; w: number; h: number }, time: number) => void): () => void {
  const down = new Set<number>();
  let start: { x: number; y: number; t: number } | null = null;
  const press = (e: PointerEvent) => {
    down.add(e.pointerId);
    const at = where(e);
    start = down.size === 1 && e.button === 0 ? { x: at.x, y: at.y, t: e.timeStamp } : null; // jari kedua: mencubit, bukan mengetuk
  };
  const lift = (e: PointerEvent) => {
    if (!down.delete(e.pointerId)) return;
    const from = start, at = where(e), now = e.timeStamp; // waktu jari diangkat, bukan waktu diproses, supaya gambar yang tersendat tidak membatalkan ketukan
    start = null;
    if (e.type === "pointercancel" || !from || down.size || now - from.t > 350 || Math.hypot(at.x - from.x, at.y - from.y) > 8) return;
    tap(at, now);
  };
  el.addEventListener("pointerdown", press);
  window.addEventListener("pointerup", lift);
  window.addEventListener("pointercancel", lift);
  return () => {
    el.removeEventListener("pointerdown", press);
    window.removeEventListener("pointerup", lift);
    window.removeEventListener("pointercancel", lift);
  };
}

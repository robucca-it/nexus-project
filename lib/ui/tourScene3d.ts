// Tur 3D: avatar orang ketiga yang berjalan di dalam model (GLB) di penampil Model 3D.
// Jalan, lari, lompat, duduk, buka pintu, tiga sudut pandang (orang ketiga, orang pertama, tampak
// atas dengan plafon terpotong), dan pindah tempat dengan ketuk dua kali. Dipakai oleh
// modelScene3d.ts; hitungan murninya ada di tour3d.ts.
//
// Tabrakan memakai sinar (bukan fisika penuh): dua sinar setinggi lutut dan dada per sumbu gerak,
// satu sinar ke bawah untuk lantai, satu sinar untuk lengan kamera. three-mesh-bvh membuat sinar
// itu murah di model jutaan segitiga; indeksnya dibangun sekali saat tur pertama dibuka.
import * as THREE from "three";
import { MeshBVH, acceleratedRaycast } from "three-mesh-bvh";
import { createAvatar, type Avatar } from "./avatar3d";
import { SKY_MEAN, lightReader, type BakedLight } from "./bakedLight3d";
import { createProbes, reflectRoom, setSky, SKY_INSIDE, type Probes, type Room } from "./room3d";
import { createSky, type Sky } from "./sky3d";
import { pointIn } from "./stageFull";
import { clampPitch, walkSetup, EYE_M, type WalkSetup } from "./walk3d";
import {
  BODY, VIEWS, angleDelta, boomLength, clamp, doorAxes, ease, facingOf, fall, findBackrest, isDoorName, isFixedName, isLeafName, isLeafShape,
  isSlidingName, isWindowName, moveDir, poseFor, sitPhase, swingSign, turnToward, type BackProbe, type Gait, type View,
} from "./tour3d";

export type Move = "fwd" | "back" | "left" | "right";
export type Prompt = "open" | "close" | "sit" | "stand" | null;
export type TourState = { view: View; prompt: Prompt; collide: boolean; doors: number };
export type Tour = {
  /** Menyiapkan tabrakan (sekali) lalu masuk tur. */
  start(): Promise<void>;
  stop(): void;
  readonly on: boolean;
  press(move: Move, down: boolean): void;
  /** Tuas layar sentuh: x = kanan, y = maju, masing-masing -1..1. Didorong penuh = lari. */
  stick(x: number, y: number): void;
  act(): void;
  jump(): void;
  view(v: View): void;
  /** Kembali ke titik awal. */
  respawn(): void;
  /** Pindah ke dekat satu titik dan menghadapnya. `radius` = jarak yang harus dikosongkan, `floor` = tinggi lantainya. */
  visit(at: [number, number, number], radius: number, floor: number): void;
  /** Letak kaki avatar. */
  where(): [number, number, number];
  /** Menggambar ulang setelah isi adegan berubah dari luar. */
  redraw(): void;
  /** Ukuran model terhadap ukuran manusia: 1 = skala sebenarnya. */
  readonly unit: number;
  /** Menyiapkan indeks tabrakan tanpa masuk tur. false = model terlalu besar, jadi tidak ada. */
  prepare(): Promise<boolean>;
  /** Menyamakan tabrakan setelah benda diwarnai atau dipindah (editor3d.ts). */
  sync(): void;
  dispose(): void;
};
type Ctx = {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; canvas: HTMLCanvasElement;
  sun: THREE.DirectionalLight; model: THREE.Object3D; box: THREE.Box3; triangles: number; baked: BakedLight | null;
  /** Pantulan yang dibaca semua bahan model. `fine` = komputer: ruangan dipotret untuk pantulannya. */
  room: Room; fine: boolean;
  /** Menggambar satu bingkai. `ms` = jarak dari bingkai sebelumnya, 0 bila baru mulai. */
  paint(ms: number): void;
  /** Masuk dan keluar tur: bingkai gambar tur menggelap sedikit di tepi. */
  framed(on: boolean): void;
  onState(state: TourState): void;
};

const KEYS: Record<string, Move> = {
  KeyW: "fwd", ArrowUp: "fwd", KeyS: "back", ArrowDown: "back",
  KeyA: "left", ArrowLeft: "left", KeyD: "right", ArrowRight: "right",
};
const OPEN_ANGLE = Math.PI * 0.48;
const MAX_DOORS = 300;

// Satu daun pintu. `parts` = daun beserta bagian yang menempel padanya (gagang, kaca); daun-daun pintu
// ganda punya `group` yang sama dan dibuka bersama.
type Door = {
  parts: { node: THREE.Object3D; world: THREE.Matrix4; parentInv: THREE.Matrix4 }[];
  group: number; slide: boolean; hinge: THREE.Vector3; free: THREE.Vector3; center: THREE.Vector3; reach: number;
  sign: 1 | -1; k: number; goal: 0 | 1; cols: THREE.Mesh[];
};
type Leaf = {
  node: THREE.Object3D; inv: THREE.Matrix4; local: THREE.Box3; up: number; wide: number; thin: number; scale: number[];
  hinge: THREE.Vector3; free: THREE.Vector3; center: THREE.Vector3; area: number;
};
/** Titik duduk: letak pinggul di dudukan dan arah hadapnya (`back` = arah itu berasal dari sandaran). */
type Seat = { x: number; y: number; z: number; facing: number; back: boolean };
const SIT_TIME = 0.95;

const pause = () => new Promise<void>((r) => setTimeout(r));
const isEditable = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
const isButton = (el: EventTarget | null) => el instanceof HTMLElement && /^(BUTTON|A|SUMMARY)$/.test(el.tagName);

export function createTour(ctx: Ctx): Tour {
  const { renderer, scene, camera, canvas, sun, model, box, baked, room, fine } = ctx;
  const setup: WalkSetup = walkSetup({ min: box.min.toArray(), max: box.max.toArray() });
  const s = setup.eye / EYE_M; // skala avatar terhadap ukuran manusia
  const ground = box.min.y;
  const size = box.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.y, size.z) || 1;
  const coarse = typeof matchMedia === "function" && matchMedia("(hover: none) and (pointer: coarse)").matches;
  // Di atas batas ini indeks tabrakan tidak dibangun (memori HP): tur tetap jalan, tanpa dinding.
  const collide = ctx.triangles <= (coarse ? 1_500_000 : 3_000_000);

  let on = false, dead = false, ready = false, want = false;
  let building: Promise<void> | null = null;
  let avatar: Avatar | null = null;
  let sky: Sky | null = null, plain: THREE.Mesh | null = null, probes: Probes | null = null, stale = 0;
  const cols: THREE.Mesh[] = [];
  const built = new Set<THREE.BufferGeometry>();
  const doors: Door[] = [];
  const solidMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const ray = new THREE.Raycaster();
  const hits: THREE.Intersection[] = [];
  const clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  const saved = { near: 0.1, sunPos: new THREE.Vector3(), sunInt: 1, sunColor: new THREE.Color(), fov: 40, env: 1 };

  // Keadaan avatar dan kamera.
  const pos = new THREE.Vector3(); // titik kaki
  let facing = 0, vy = 0, grounded = true, phase = 0, gait: Gait = "idle";
  let view: View = "third";
  let yaw = 0, pitch = -0.18, topPitch = -1.2;
  let boomWant = 3.4 * s, boom = boomWant, topDist = 9 * s, eye = setup.eye;
  let prompt: Prompt = null, near: Door | null = null, seat: Seat | null = null;
  let sit: { from: THREE.Vector3; front: THREE.Vector3; to: THREE.Vector3; f0: number; turn: number; h: number; k: number; goal: 0 | 1 } | null = null;
  const seatMemo = new Map<string, Seat | null>(); // titik duduk yang sudah dihitung, per letak permukaan
  const held = new Set<Move>();
  let stickX = 0, stickY = 0, shift = false;
  let frame = 0, last = 0, hot = 0, scanT = 0, floorNow = 0, viewY = 0;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  const DOWN = new THREE.Vector3(0, -1, 0), UP = new THREE.Vector3(0, 1, 0);
  const eyes = new THREE.Vector3();
  const M1 = new THREE.Matrix4(), M2 = new THREE.Matrix4(), M3 = new THREE.Matrix4();

  // Matahari: bayangan diam bila seluruh model muat di peta bayangan, selain itu mengikuti avatar.
  const sunDir = baked ? baked.sunDir.clone() : new THREE.Vector3(0.45, 0.82, 0.35).normalize();
  const shadowHalf = clamp(span * 0.75, 10 * s, 45 * s);
  const follow = span * 0.75 > 45 * s;
  // Model berat: bayangan matahari dihitung sekali saja (tanpa avatar), bukan tiap gambar. Hanya untuk cahaya tertanam,
  // karena mataharinya kuat dan tanpa bayangan akan menembus atap.
  const heavy = ctx.triangles > (coarse ? 300_000 : 2_500_000), still = heavy && baked !== null && !follow, shadows = !heavy || still;
  const shadowDist = Math.max(span * 1.6, 30 * s);
  const emit = () => ctx.onState({ view, prompt, collide: collide && cols.length > 0, doors: doors.length });

  // Sinar ke benda padat: hanya mesh yang kotaknya terjangkau yang diperiksa.
  const cast = (from: THREE.Vector3, dir: THREE.Vector3, far: number, all = false): THREE.Intersection[] => {
    hits.length = 0;
    ray.set(from, dir);
    ray.far = far;
    ray.firstHitOnly = !all;
    for (const c of cols) {
      const b = c.userData.box as THREE.Box3;
      if (b.distanceToPoint(from) > far || !ray.ray.intersectsBox(b)) continue;
      c.raycast(ray, hits);
    }
    if (hits.length > 1) hits.sort((p, q) => p.distance - q.distance);
    return hits;
  };
  const normalY = (h: THREE.Intersection) => (h.face ? Math.abs(A.copy(h.face.normal).transformDirection(h.object.matrixWorld).y) : 0);

  const syncCollider = (c: THREE.Mesh) => {
    const src = c.userData.src as THREE.Mesh;
    c.matrix.copy(src.matrixWorld);
    c.matrixWorld.copy(src.matrixWorld);
    if (!src.geometry.boundingBox) src.geometry.computeBoundingBox();
    (c.userData.box as THREE.Box3).copy(src.geometry.boundingBox!).applyMatrix4(src.matrixWorld);
  };

  /** Mesh yang padat, sekaligus mengatur bayangannya. Mesh yang bendanya sudah dilepas (editor3d.ts) tidak digambar, jadi tidak padat. */
  const solids = (): THREE.Mesh[] => {
    const meshes: THREE.Mesh[] = [];
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry?.attributes.position || !m.layers.mask) return;
      if (shadows) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        // Kaca dan bahan tembus pandang tidak menahan cahaya matahari.
        m.castShadow = !mats.some((x) => x.transparent || x.opacity < 1);
        m.receiveShadow = true;
      }
      if ((m as THREE.InstancedMesh).isInstancedMesh || (m as THREE.SkinnedMesh).isSkinnedMesh) return;
      meshes.push(m);
    });
    return meshes;
  };
  const indexed = (g: THREE.BufferGeometry): boolean => {
    if (g.boundsTree) return true;
    try {
      g.boundsTree = new MeshBVH(g, { indirect: true });
      built.add(g);
      return true;
    } catch {
      return false; // geometri yang tidak bisa diindeks dilewati: benda itu bisa ditembus
    }
  };
  const collider = (m: THREE.Mesh): THREE.Mesh | null => {
    if (!indexed(m.geometry)) return null;
    const c = new THREE.Mesh(m.geometry, solidMat);
    c.raycast = acceleratedRaycast;
    c.matrixAutoUpdate = false;
    c.userData.src = m;
    c.userData.box = new THREE.Box3();
    syncCollider(c);
    cols.push(c);
    return c;
  };
  async function build() {
    model.updateMatrixWorld(true);
    if (collide) {
      let t0 = performance.now();
      for (const m of solids()) {
        const fresh = !m.geometry.boundsTree;
        collider(m);
        if (fresh && performance.now() - t0 > 16) {
          await pause();
          if (dead) return;
          t0 = performance.now();
        }
      }
    } else solids();
    ready = true;
    sync(); // benda yang diubah selama penyiapan
    findDoors();
  }
  const sync = () => {
    seatMemo.clear();
    if (on) stale = 0.5; // pantulan dipotret ulang setelah bendanya berhenti digeser
    if (!ready) return;
    const live = new Set<THREE.Object3D>(solids());
    if (!collide) return;
    const gone = (c: THREE.Mesh) => !live.has(c.userData.src as THREE.Object3D);
    for (const d of doors) d.cols = d.cols.filter((c) => !gone(c));
    for (let i = cols.length - 1; i >= 0; i--) if (gone(cols[i])) { built.delete(cols[i].geometry); cols.splice(i, 1); }
    const had = new Set(cols.map((c) => c.userData.src as THREE.Object3D));
    for (const m of live as Set<THREE.Mesh>) {
      if (had.has(m)) continue;
      const c = collider(m);
      // Daun pintu yang dicat: potongannya ikut berayun bersama daunnya.
      if (c) for (const d of doors) for (const part of d.parts) { let o: THREE.Object3D | null = m; while (o && o !== part.node) o = o.parent; if (o) d.cols.push(c); }
    }
    for (const c of cols) if ((c.userData.src as THREE.Object3D).userData.piece) syncCollider(c);
  };

  // Pintu = komponen yang namanya mengandung "pintu"/"door" (nama dari berkas, hanya dicocokkan).
  function findDoors() {
    const bySrc = new Map<THREE.Object3D, THREE.Mesh>(cols.map((c) => [c.userData.src as THREE.Object3D, c]));
    const label = (o: THREE.Object3D) => String((o.userData as { name?: unknown }).name ?? o.name ?? "");
    const claimed = new Set<THREE.Object3D>();
    let groups = 0;
    // Kotak semua mesh di bawah `node`, diukur di ruang lokal `inv`.
    const boxIn = (node: THREE.Object3D, inv: THREE.Matrix4, out: THREE.Box3) => {
      const part = new THREE.Box3(), m4 = new THREE.Matrix4();
      out.makeEmpty();
      node.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.geometry?.attributes.position) return;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        out.union(part.copy(m.geometry.boundingBox!).applyMatrix4(m4.multiplyMatrices(inv, m.matrixWorld)));
      });
      return out;
    };
    // Ukuran satu calon daun; null bila bentuknya bukan daun pintu.
    const measure = (node: THREE.Object3D): Leaf | null => {
      if (!node.parent || claimed.has(node)) return null;
      const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
      const local = boxIn(node, inv, new THREE.Box3());
      if (local.isEmpty()) return null;
      const up = A.set(0, 1, 0).transformDirection(inv).toArray();
      const scale = B.setFromMatrixScale(node.matrixWorld).toArray();
      const axes = doorAxes({ min: local.min.toArray(), max: local.max.toArray() }, up, scale);
      const dim = (i: number) => (local.max.getComponent(i) - local.min.getComponent(i)) * scale[i];
      if (!isLeafShape(dim(axes.wide), dim(axes.up), dim(axes.thin), s)) return null;
      return {
        node, inv, local, up: axes.up, wide: axes.wide, thin: axes.thin, scale,
        hinge: new THREE.Vector3(...axes.hinge).applyMatrix4(node.matrixWorld), free: new THREE.Vector3(...axes.free).applyMatrix4(node.matrixWorld),
        center: local.getCenter(new THREE.Vector3()).applyMatrix4(node.matrixWorld), area: dim(axes.wide) * dim(axes.up),
      };
    };
    const register = (leaf: Leaf, slide: boolean): Door | null => {
      if (claimed.has(leaf.node) || doors.length >= MAX_DOORS) return null;
      const nodes = [leaf.node];
      // Saudara yang menempel pada daun (gagang, kaca, bagian mesh berbahan lain) ikut bergerak. Kusen tidak.
      const sibs = leaf.node.parent!.children;
      if (sibs.length <= 400) {
        const b = new THREE.Box3();
        const tol = (axis: number, m: number) => (m * s) / (leaf.scale[axis] || 1);
        for (const sib of sibs) {
          if (sib === leaf.node || claimed.has(sib) || isFixedName(label(sib)) || boxIn(sib, leaf.inv, b).isEmpty()) continue;
          let fits = true;
          for (const [axis, m] of [[leaf.wide, 0.03], [leaf.up, 0.03], [leaf.thin, 0.12]] as const) {
            if (b.min.getComponent(axis) < leaf.local.min.getComponent(axis) - tol(axis, m) || b.max.getComponent(axis) > leaf.local.max.getComponent(axis) + tol(axis, m)) fits = false;
          }
          if (fits) nodes.push(sib);
        }
      }
      const mine: THREE.Mesh[] = [];
      const parts = nodes.map((node) => {
        claimed.add(node);
        node.traverse((o) => { const c = bySrc.get(o); if (c) mine.push(c); });
        node.matrixAutoUpdate = false;
        node.updateMatrix();
        return { node, world: node.matrixWorld.clone(), parentInv: node.parent!.matrixWorld.clone().invert() };
      });
      const door: Door = {
        parts, group: ++groups, slide, hinge: leaf.hinge, free: leaf.free, center: leaf.center,
        reach: leaf.hinge.distanceTo(leaf.free) / 2 + 1.2 * s, sign: 1, k: 0, goal: 0, cols: mine,
      };
      doors.push(door);
      return door;
    };
    // Satu komponen bernama pintu: bisa satu daun, pintu ganda, atau grup yang berisi beberapa pintu.
    const doorAt = (o: THREE.Object3D): number => {
      const inner = () => { let n = 0; for (const c of [...o.children]) n += visit(c); return n; };
      let cands: Leaf[] = [];
      o.traverse((d) => {
        if (d === o || !isLeafName(label(d)) || isWindowName(label(d))) return;
        const leaf = measure(d);
        if (leaf) cands.push(leaf);
      });
      if (!cands.length) {
        const kids = o.children.filter((c) => isDoorName(label(c))).length;
        const self = measure(o);
        if (kids >= 2 || (kids === 1 && !self)) { const n = inner(); if (n) return n; }
        const slabs = o.children.filter((c) => !c.userData.piece).map(measure).filter((l): l is Leaf => !!l);
        cands = slabs.length >= 2 ? slabs : self ? [self] : slabs;
      }
      if (!cands.length) return inner();
      const slide = isSlidingName(label(o));
      const made: Door[] = [];
      for (const leaf of cands.sort((p, q) => q.area - p.area)) {
        const d = register(leaf, slide || isSlidingName(label(leaf.node)));
        if (d) made.push(d);
      }
      // Daun yang ujungnya bertemu adalah pintu ganda: dibuka bersama, engsel di ujung luar.
      const tol = 0.1 * s;
      for (let i = 0; i < made.length; i++) for (let j = 0; j < made.length; j++) {
        if (i === j) continue;
        const p = made[i], q = made[j];
        const hingeMeets = Math.min(p.hinge.distanceTo(q.hinge), p.hinge.distanceTo(q.free)) <= tol;
        const freeMeets = Math.min(p.free.distanceTo(q.hinge), p.free.distanceTo(q.free)) <= tol;
        if (!hingeMeets && !freeMeets) continue;
        const g = Math.min(p.group, q.group);
        for (const d of made) if (d.group === p.group || d.group === q.group) d.group = g;
        if (hingeMeets && !freeMeets) { const t = p.hinge; p.hinge = p.free; p.free = t; }
      }
      return made.length;
    };
    const visit = (o: THREE.Object3D): number => {
      if (doors.length >= MAX_DOORS || claimed.has(o)) return 0;
      if (o !== model && isDoorName(label(o))) return doorAt(o);
      let n = 0;
      for (const c of [...o.children]) n += visit(c);
      return n;
    };
    visit(model);
  }
  // Putar (atau geser) pintu di ruang dunia supaya skala dan cerminan komponen tidak merusak ayunannya.
  function poseDoor(d: Door) {
    const k = ease(d.k);
    if (d.slide) M1.makeTranslation(A.subVectors(d.hinge, d.free).multiplyScalar(0.94 * k));
    else {
      M1.makeTranslation(d.hinge.x, 0, d.hinge.z);
      M1.multiply(M2.makeRotationY(d.sign * OPEN_ANGLE * k));
      M1.multiply(M2.makeTranslation(-d.hinge.x, 0, -d.hinge.z));
    }
    for (const part of d.parts) {
      part.node.matrix.multiplyMatrices(part.parentInv, M3.multiplyMatrices(M1, part.world));
      part.node.matrixWorldNeedsUpdate = true;
      part.node.updateMatrixWorld(true);
    }
    for (const c of d.cols) syncCollider(c);
  }

  // Lantai di bawah satu titik: sinar turun dari setinggi satu anak tangga di atas kaki.
  const floorAt = (x: number, y: number, z: number): number => {
    if (!cols.length) return ground;
    const from = A.set(x, y + setup.step, z);
    const h = cast(from, DOWN, Math.max(from.y - ground, 0) + setup.step)[0];
    return h ? Math.max(h.point.y, ground) : ground;
  };
  const knee = 0.5 * s;
  const blocked = (dx: number, dz: number, len: number): boolean => {
    if (!cols.length) return false;
    C.set(dx / len, 0, dz / len);
    const far = len + setup.radius;
    // Dua sinar mendatar menangkap bidang tegak (dinding, sisi lemari). Sinar bawah lebih tinggi dari
    // dua anak tangga: jangkauannya (radius badan) melewati satu pijakan, jadi tidak boleh tersangkut di anak tangga berikutnya.
    if (cast(B.set(pos.x, pos.y + knee, pos.z), C, far).length > 0 || cast(B.set(pos.x, pos.y + 1.05 * s, pos.z), C, far).length > 0) return true;
    // Satu sinar turun di depan badan menangkap bidang datar yang lolos dari sinar mendatar: daun meja,
    // dudukan kursi, balok rendah. Berhenti di atas tinggi anak tangga supaya tangga tetap bisa dinaiki.
    const ahead = len + setup.radius * 0.5;
    return cast(B.set(pos.x + C.x * ahead, pos.y + 1.6 * s, pos.z + C.z * ahead), DOWN, 1.6 * s - setup.step).length > 0;
  };
  const slide = (dx: number, dz: number): number => {
    const len = Math.hypot(dx, dz);
    if (!len || blocked(dx, dz, len)) return 0;
    pos.x += dx;
    pos.z += dz;
    return len;
  };

  const SEAT_MIN = 0.25 * s, SEAT_MAX = 0.62 * s; // meja kopi setinggi 0,65 m ke atas bukan dudukan
  // Sinar ke bawah yang tidak lolos lewat celah bilah: bila titiknya kosong, geser sedikit.
  const drop = (x: number, y: number, z: number, far: number, min: number): THREE.Intersection | undefined => {
    let first: THREE.Intersection | undefined;
    for (const [dx, dz] of [[0, 0], [0.022, 0.022], [-0.022, 0.022], [0.022, -0.022]]) {
      const h = cast(B.set(x + dx * s, y, z + dz * s), DOWN, far)[0];
      if (h && h.point.y >= min) return h;
      first ??= h;
    }
    return first;
  };
  // Titik duduk pada satu permukaan: di tengah dudukan, membelakangi sandaran. Tanpa sandaran (bangku, ranjang)
  // avatar duduk membelakangi arah datangnya. Sinar mulai rendah supaya kursi yang terselip di meja tetap terbaca.
  const seatSpot = (px: number, py: number, pz: number): Seat | null => {
    const level = (x: number, z: number) => {
      const h = drop(x, py + 0.2 * s, z, 0.27 * s, py - 0.06 * s);
      return h !== undefined && Math.abs(h.point.y - py) < 0.06 * s && normalY(h) > 0.8;
    };
    let x = px, z = pz;
    for (const a of [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4]) {
      const dx = Math.sin(a), dz = Math.cos(a);
      // Satu titik yang meleset dimaafkan: celah bilah kursi kawat atau jahitan bantal.
      const reach = (sign: number) => {
        let r = 0;
        for (let k = 1, miss = 0; k <= 7 && miss < 2; k++) {
          if (level(x + dx * sign * k * 0.06 * s, z + dz * sign * k * 0.06 * s)) { r = k * 0.06; miss = 0; } else miss++;
        }
        return r;
      };
      const f = reach(1), b = reach(-1);
      if (f + b < 0.23) return null; // terlalu sempit untuk diduduki: pot, daun tanaman, tepi benda
      if (f + b > 0.7) continue; // permukaan panjang (sofa, bangku): tetap di titik yang dipilih
      x += dx * ((f - b) / 2) * s;
      z += dz * ((f - b) / 2) * s;
    }
    const probes: BackProbe[] = [];
    for (let i = 0; i < 16; i++) {
      const angle = (i * Math.PI) / 8;
      let levels = 0, dist = Infinity;
      for (const up of [0.18, 0.26, 0.34, 0.42]) {
        const h = cast(B.set(x, py + up * s, z), C.set(-Math.sin(angle), 0, -Math.cos(angle)), 0.55 * s)[0];
        if (h) { levels++; dist = Math.min(dist, h.distance / s); }
      }
      if (levels) probes.push({ angle, levels, dist });
    }
    const back = findBackrest(probes);
    if (!back) return { x, y: py, z, facing: 0, back: false };
    // Punggung menempel ringan pada sandaran. Di sofa yang dalam avatar maju supaya lututnya sampai di tepi
    // dan betisnya tidak menembus bantalan.
    const bx = -Math.sin(back.angle), bz = -Math.cos(back.angle);
    const shift = clamp(back.dist - 0.2, -0.15, 0.3);
    let edge = 0;
    for (let r = 0.06; r < 0.9; r += 0.06) {
      const h = drop(x + bx * (shift - r) * s, py + 0.2 * s, z + bz * (shift - r) * s, 0.35 * s, py - 0.15 * s);
      if (!h || h.point.y < py - 0.15 * s) break;
      edge = r;
    }
    const at = (shift - Math.max(0, edge - 0.32)) * s;
    return { x: x + bx * at, y: py, z: z + bz * at, facing: back.angle + Math.PI, back: true };
  };
  // Dudukan di sekitar avatar: permukaan datar setinggi kursi/sofa/ranjang, yang di depan didahulukan. Di samping
  // dan di belakang hanya kursi bersandaran, supaya meja rendah atau undakan tidak ikut ditawarkan.
  const findSeat = (): Seat | null => {
    if (!cols.length || !grounded) return null;
    for (const turn of [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2.1, -2.1, 2.6, -2.6, Math.PI]) {
      const dir = facing + turn, fx = -Math.sin(dir), fz = -Math.cos(dir);
      for (const reach of [0.5, 0.8]) {
        const x = pos.x + fx * reach * s, z = pos.z + fz * reach * s;
        let h = drop(x, pos.y + 1.0 * s, z, 0.85 * s, pos.y + SEAT_MIN);
        const table = h !== undefined && h.point.y - pos.y > SEAT_MAX && h.point.y - pos.y < 0.85 * s;
        if (h && table) h = drop(x, h.point.y - 0.06 * s, z, 0.5 * s, pos.y + SEAT_MIN);
        if (!h) continue;
        const y = h.point.y, height = y - pos.y;
        if (height < SEAT_MIN || height > SEAT_MAX || normalY(h) <= 0.75) continue;
        const key = [x, y, z].map((v) => Math.round(v / (0.05 * s))).join();
        let spot = seatMemo.get(key);
        if (spot === undefined) {
          if (seatMemo.size > 400) seatMemo.clear();
          seatMemo.set(key, spot = seatSpot(x, y, z));
        }
        if (!spot) continue;
        if (!spot.back) spot.facing = dir + Math.PI;
        if (!spot.back && (turn || table)) continue;
        // Jalur ke dudukan tidak boleh menembus dinding; sandaran kursi itu sendiri boleh dilewati dari samping atau belakang.
        const dx = spot.x - pos.x, dz = spot.z - pos.z, len = Math.hypot(dx, dz);
        if (len < 1e-4 || len > 1.3 * s) continue;
        C.set(dx / len, 0, dz / len);
        if (cast(B.set(pos.x, pos.y + 1.15 * s, pos.z), C, len).length > 0) continue;
        const wall = cast(B.set(pos.x, y + 0.25 * s, pos.z), C, len)[0];
        if (wall && (!spot.back || wall.distance < len - 0.45 * s)) continue;
        return spot;
      }
    }
    return null;
  };
  // Model dengan cahaya tertanam: avatar ikut gelap terangnya ruangan, dibaca dari lantai di bawah kakinya.
  const readLight = baked ? lightReader(baked.scale) : null;
  let lit = 1, litGoal = 1, indoor = 0, indoorGoal = 0;
  const skins = new WeakSet<THREE.Material>();
  const lightAvatar = (dt: number): boolean => {
    if (!avatar || !readLight || !baked) return false;
    // Mata beradaptasi: di halaman yang terik pajanan turun, begitu masuk ruangan naik lagi perlahan.
    const shift = indoorGoal - indoor;
    indoor += shift * Math.min(1, dt * 2.5);
    renderer.toneMappingExposure = baked.exposure * (0.5 + 0.5 * indoor);
    const gap = litGoal - lit;
    lit += gap * Math.min(1, dt * 5);
    // Di komputer avatar diterangi potret ruangannya sendiri (room3d.ts); tanpa potret, langitnya diredupkan.
    // Diperiksa terus karena badan avatar yang sebenarnya baru datang setelah tur dimulai.
    avatar.root.traverse((o) => {
      const mat = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).material as THREE.MeshStandardMaterial : null;
      if (still) o.castShadow = false;
      if (!mat?.isMeshStandardMaterial) return;
      if (!skins.has(mat)) {
        skins.add(mat);
        if (fine) reflectRoom(mat, room); else { mat.envMap = scene.environment; mat.needsUpdate = true; }
      }
      if (!fine) mat.envMapIntensity = lit;
    });
    return Math.abs(gap) > 0.01 || Math.abs(shift) > 0.01;
  };
  const scan = () => {
    if (readLight) {
      const h = cast(B.set(pos.x, pos.y + setup.step, pos.z), DOWN, 2 * setup.step + s)[0];
      const v = h ? readLight(h) : null;
      if (v !== null) litGoal = clamp(v / SKY_MEAN, 0.2, 1.3);
      indoorGoal = cast(B.set(pos.x, pos.y + 1.8 * s, pos.z), UP, 15 * s).length ? 1 : 0;
    }
    let next: Prompt = null;
    near = null;
    seat = null;
    if (sit) next = sit.goal ? "stand" : null;
    else {
      let best = Infinity;
      for (const d of doors) {
        const dist = Math.hypot(d.center.x - pos.x, d.center.z - pos.z);
        if (dist < d.reach && dist < best && Math.abs(d.center.y - (pos.y + s)) < 2.2 * s) { best = dist; near = d; }
      }
      // Pintu di samping tidak mengalahkan dudukan yang tepat di depan avatar.
      if (near) {
        const d: Door = near;
        const dx = d.center.x - pos.x, dz = d.center.z - pos.z, len = Math.hypot(dx, dz);
        const ahead = len < 1e-6 || (-Math.sin(facing) * dx - Math.cos(facing) * dz) / len > 0.5;
        if (!ahead && (seat = findSeat())) near = null;
      }
      if (near) next = (near as Door).goal ? "close" : "open";
      else if (seat || (seat = findSeat())) next = "sit";
    }
    if (next !== prompt) { prompt = next; emit(); }
  };

  const lookDir = (y: number, p: number, out: THREE.Vector3) => out.set(-Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p));
  const frameCamera = (dt: number) => {
    const head = sit ? (sit.h / s + BODY.seatPad + 0.62) * s : setup.eye;
    eye += (head - eye) * Math.min(1, dt * 8);
    if (view === "first") {
      camera.position.set(pos.x, viewY + eye, pos.z);
      camera.rotation.set(pitch, yaw, 0, "YXZ");
      if (avatar) avatar.root.visible = false;
      return;
    }
    const top = view === "top";
    const p = top ? topPitch : pitch;
    const target = A.set(pos.x, viewY + (top ? s : eye * 0.92), pos.z);
    const dir = lookDir(yaw, p, C);
    let len = topDist;
    if (!top) {
      const h = cols.length ? cast(target, B.copy(dir).negate(), boomWant + 0.3 * s)[0] : null;
      const want = boomLength(boomWant, h ? h.distance : null, 0.3 * s, 0.05 * s);
      boom = want < boom ? want : boom + (want - boom) * Math.min(1, dt * 5);
      len = boom;
      // Saat menengadah kamera turun: lengan dipendekkan supaya kamera tetap di atas bidang tanah.
      if (dir.y > 1e-6) len = Math.max(Math.min(len, (target.y - ground - 0.15 * s) / dir.y), 0.05 * s);
    }
    camera.position.copy(target).addScaledVector(dir, -len);
    camera.rotation.set(p, yaw, 0, "YXZ");
    // Lengan kamera terlalu pendek (ruang sempit): avatar disembunyikan supaya kepalanya tidak menutupi layar.
    if (avatar) avatar.root.visible = top || len > 0.95 * s;
  };

  const step = (dt: number): boolean => {
    let busy = false, bow = 0;
    const kx = (held.has("right") ? 1 : 0) - (held.has("left") ? 1 : 0), ky = (held.has("fwd") ? 1 : 0) - (held.has("back") ? 1 : 0);
    const keys = kx !== 0 || ky !== 0;
    const move = moveDir(keys ? kx : stickX, keys ? ky : stickY, yaw);
    const running = keys ? shift : move.mag > 0.92;

    if (sit) {
      // Duduk: geser ke dudukan sambil berbalik; mendorong arah = berdiri.
      if (sit.goal && sit.k >= 1 && move.mag > 0.3) sit.goal = 0;
      sit.k = clamp(sit.k + (sit.goal ? dt : -dt) / SIT_TIME, 0, 1);
      const m = sitPhase(sit.k);
      pos.lerpVectors(sit.from, sit.front, m.step).lerp(sit.to, m.drop);
      const before = facing;
      facing = sit.f0 + sit.turn * m.step;
      if (view === "first") yaw += facing - before; // kamera ikut berbalik bersama badan
      bow = m.bow;
      gait = sit.k < 0.5 ? "walk" : "sit";
      if (gait === "walk") phase += dt * 9;
      if (sit.k > 0 && sit.k < 1) busy = true;
      if (!sit.goal && sit.k <= 0) { facing = sit.f0; sit = null; gait = "idle"; busy = true; }
    } else {
      let walked = 0;
      if (move.mag > 0) {
        const speed = setup.speed * (running ? 2.4 : keys ? 1 : Math.max(0.35, move.mag / 0.92)) * dt;
        // Langkah panjang (lari di perangkat lambat) dipotong supaya sinar di depan badan tidak menjangkau
        // dua anak tangga sekaligus; kaki mengikuti lantai di tiap potongan.
        const n = clamp(Math.ceil(speed / (0.08 * s)), 1, 6);
        for (let i = 0; i < n; i++) {
          walked += slide((move.dx * speed) / n, 0) + slide(0, (move.dz * speed) / n);
          if (!grounded || i === n - 1) continue;
          const f = floorAt(pos.x, pos.y, pos.z);
          if (f >= pos.y - setup.step * 1.2) pos.y = f;
        }
        facing = turnToward(facing, facingOf(move.dx, move.dz), dt * 11);
        busy = true;
      }
      if (view === "first") facing = yaw;
      const floor = floorNow = floorAt(pos.x, pos.y, pos.z);
      if (grounded) {
        if (floor < pos.y - setup.step * 1.2) grounded = false; // melangkah dari tepi: jatuh
        else {
          const d = floor - pos.y;
          pos.y += d * Math.min(1, dt * 30);
          if (Math.abs(d) > 0.002 * s) busy = true;
        }
      }
      if (!grounded) {
        const f = fall(pos.y, vy, floor, dt, 9.8 * s * 1.6);
        pos.y = f.y; vy = f.vy; grounded = f.grounded;
        busy = true;
      }
      gait = !grounded ? "air" : walked > 0 ? (running ? "run" : "walk") : "idle";
      if (walked > 0) phase += (walked / ((running ? 1.15 : 0.72) * s)) * Math.PI;
    }

    // Tinggi yang digambar mengikuti kaki dengan halus (tangga tidak membuat kamera tersentak); di udara langsung.
    viewY = grounded || sit ? viewY + (pos.y - viewY) * Math.min(1, dt * 12) : pos.y;
    if (Math.abs(pos.y - viewY) > 0.002 * s) busy = true;

    for (const d of doors) {
      if (d.k === d.goal) continue;
      d.k = clamp(d.k + (d.goal ? dt : -dt) / 0.6, 0, 1);
      poseDoor(d);
      busy = true;
    }

    if (avatar) {
      avatar.root.position.set(pos.x, viewY, pos.z);
      avatar.root.rotation.y = facing;
      const pose = poseFor(gait, phase, sit ? sit.h / s : 0.45);
      pose.lean += bow;
      avatar.pose(pose, 1 - Math.exp(-dt * (gait === "run" || gait === "walk" ? 22 : 10)));
      avatar.blob.position.set(pos.x, (sit ? pos.y : floorNow) + 0.012 * s, pos.z);
    }
    const before = boom;
    frameCamera(dt);
    if (Math.abs(boom - before) > 0.001 * s) busy = true;

    if (lightAvatar(dt)) busy = true;
    if (stale > 0) {
      stale -= dt;
      busy = true;
      if (stale <= 0) { probes?.renew(); sun.shadow.needsUpdate = true; }
    }
    if (probes && view !== "top" && probes.update(eyes.set(pos.x, viewY + EYE_M * s, pos.z), dt)) busy = true;

    if (view === "top") {
      const cut = pos.y + 2.05 * s;
      if (Math.abs(clip.constant - cut) > 0.001 * s) { clip.constant += (cut - clip.constant) * Math.min(1, dt * 6); busy = true; }
    }
    if (shadows && follow) {
      sun.target.position.copy(pos);
      sun.position.copy(pos).addScaledVector(sunDir, shadowDist);
      sun.target.updateMatrixWorld();
    }
    scanT -= dt;
    if (scanT <= 0) { scanT = 0.12; scan(); }
    return busy;
  };

  const tick = (now: number) => {
    frame = 0;
    if (dead || !on) return;
    const gap = now - (last || now), dt = Math.min(gap / 1000, 0.05);
    last = now;
    hot = step(dt) ? 0.9 : hot - dt;
    ctx.paint(gap);
    if (hot > 0) frame = requestAnimationFrame(tick);
  };
  const wake = () => {
    hot = 0.9;
    if (on && !frame) { last = 0; frame = requestAnimationFrame(tick); }
  };

  const lightScene = (enter: boolean) => {
    if (enter) {
      saved.sunPos.copy(sun.position);
      saved.sunInt = sun.intensity;
      saved.env = scene.environmentIntensity;
      saved.sunColor.copy(sun.color);
      sun.intensity = baked ? (shadows ? baked.sunPower : 0) : 2.1;
      if (!baked) sun.color.set(0xfff3e0);
      scene.environmentIntensity = baked ? 1 : 0.55;
      if (baked && scene.environment) setSky(room, scene.environment, fine ? 1 : SKY_INSIDE); // tanpa potret ruangan, yang terpantul di dalam adalah langit: ditipiskan
      const center = box.getCenter(new THREE.Vector3());
      sun.target.position.copy(center);
      sun.position.copy(center).addScaledVector(sunDir, shadowDist);
      scene.add(sun.target);
      sun.target.updateMatrixWorld();
      if (shadows) {
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
        sun.castShadow = true;
        sun.shadow.autoUpdate = !still;
        sun.shadow.needsUpdate = true;
        sun.shadow.mapSize.setScalar(coarse ? 1024 : baked ? 4096 : 2048); // matahari lebih kuat: tepi bayangan harus lebih halus
        const cam = sun.shadow.camera;
        cam.left = cam.bottom = -shadowHalf;
        cam.right = cam.top = shadowHalf;
        cam.near = 0.1 * s;
        cam.far = shadowDist + span * 2;
        cam.updateProjectionMatrix();
        sun.shadow.bias = -0.0005;
        sun.shadow.normalBias = 0.03 * s;
        sun.shadow.radius = coarse ? 1 : 2.5; // tepi bayangan matahari melembut
      }
    } else {
      sun.castShadow = false;
      sun.intensity = saved.sunInt;
      sun.color.copy(saved.sunColor);
      sun.position.copy(saved.sunPos);
      sun.target.position.set(0, 0, 0);
      sun.target.updateMatrixWorld(); // tanpa ini arah cahaya mode orbit tetap menunjuk ke tengah model
      scene.remove(sun.target);
      scene.environmentIntensity = saved.env;
      if (baked) renderer.toneMappingExposure = baked.exposure;
    }
  };

  // Model berpondasi atau rumah panggung: lantainya jauh di atas dasar model, jadi dari tanah di luar
  // tidak bisa dinaiki (lebih tinggi dari lompatan). Untuk model seperti itu titik mulai dipindah ke
  // lantai di dalam model, sedekat mungkin dengan sisi depan. Dihitung sekali.
  let home: THREE.Vector3 | null | undefined;
  const N3 = new THREE.Matrix3();
  const findHome = (): THREE.Vector3 | null => {
    if (!cols.length) return null;
    const N = 7, top = box.max.y + s;
    const floors: { x: number; y: number; z: number }[] = [];
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const x = box.min.x + (size.x * (i + 0.5)) / N, z = box.min.z + (size.z * (j + 0.5)) / N;
      const all = cast(A.set(x, top, z), DOWN, top - ground + s, true); // dari atas ke bawah
      // Lantai terendah di kolom ini: menghadap ke atas dan punya ruang kepala di atasnya.
      for (let k = all.length - 1; k >= 0; k--) {
        const h = all[k];
        if (!h.face || B.copy(h.face.normal).applyNormalMatrix(N3.getNormalMatrix(h.object.matrixWorld)).y <= 0.7) continue;
        if ((k > 0 ? all[k - 1].point.y : Infinity) - h.point.y < 1.9 * s) continue;
        floors.push({ x, y: h.point.y, z });
        break;
      }
    }
    if (floors.length < 5) return null;
    const median = floors.map((f) => f.y).sort((p, q) => p - q)[floors.length >> 1];
    if (median - ground <= 0.75 * s) return null; // lantai terjangkau dari tanah: mulai di luar seperti biasa
    const cx = (box.min.x + box.max.x) / 2;
    const near = floors.filter((f) => Math.abs(f.y - median) <= setup.step).sort((p, q) => Math.hypot(p.x - cx, p.z - box.max.z) - Math.hypot(q.x - cx, q.z - box.max.z));
    for (const f of near) {
      let clear = true;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        C.set(dx, 0, dz);
        if (cast(B.set(f.x, f.y + knee, f.z), C, 0.5 * s).length || cast(B.set(f.x, f.y + 1.05 * s, f.z), C, 0.5 * s).length) clear = false;
      }
      if (clear) return new THREE.Vector3(f.x, f.y, f.z);
    }
    return null;
  };

  const spawn = () => {
    if (home === undefined) home = findHome();
    pos.set(setup.start[0], ground, setup.start[2]);
    pos.y = floorNow = viewY = floorAt(pos.x, ground + 2.2 * s - setup.step, pos.z);
    if (home) { pos.copy(home); floorNow = viewY = pos.y; }
    facing = yaw = setup.yaw;
    pitch = -0.18;
    vy = 0; grounded = true; sit = null; gait = "idle";
    boom = boomWant;
    clip.constant = pos.y + 2.05 * s;
  };

  const FOV: Record<View, number> = { third: 56, first: 66, top: 46 };
  const setView = (v: View) => {
    if (!on || !VIEWS.includes(v) || v === view) return;
    view = v;
    camera.fov = FOV[v];
    camera.updateProjectionMatrix();
    renderer.clippingPlanes = v === "top" ? [clip] : [];
    clip.constant = pos.y + 2.05 * s;
    if (v === "first") { yaw = facing; pitch = 0; }
    if (v === "third") pitch = -0.18;
    emit();
    wake();
  };
  const act = () => {
    if (!on) return;
    if (sit) { if (sit.k >= 1) sit.goal = 0; }
    else if (near) {
      const goal = near.goal ? 0 : 1;
      const group = near.group;
      // Pintu tidak ditutup selagi avatar berdiri di jalur daunnya, supaya tidak terjepit di dalam daun.
      const inWay = (d: Door) => {
        const vx = d.free.x - d.hinge.x, vz = d.free.z - d.hinge.z;
        const t = clamp(((pos.x - d.hinge.x) * vx + (pos.z - d.hinge.z) * vz) / (vx * vx + vz * vz || 1), 0, 1);
        return Math.hypot(pos.x - d.hinge.x - vx * t, pos.z - d.hinge.z - vz * t) < setup.radius;
      };
      if (!goal && doors.some((d) => d.group === group && inWay(d))) return;
      for (const d of doors) {
        if (d.group !== near.group) continue;
        if (d.k === 0) d.sign = swingSign([d.hinge.x, d.hinge.z], [d.free.x, d.free.z], [pos.x, pos.z]);
        d.goal = goal;
      }
    } else if (seat && grounded) {
      const to = new THREE.Vector3(seat.x, pos.y, seat.z);
      const front = to.clone().add(A.set(-Math.sin(seat.facing), 0, -Math.cos(seat.facing)).multiplyScalar(0.34 * s));
      // Kursi terselip di meja: masuk dari sisi datangnya, bukan menembus daun meja.
      const top = cast(B.set(front.x, pos.y + 1.1 * s, front.z), DOWN, 0.5 * s)[0];
      if (top) front.copy(to).add(A.copy(pos).sub(to).setLength(Math.min(0.34 * s, pos.distanceTo(to))));
      sit = { from: pos.clone(), front, to, f0: facing, turn: angleDelta(facing, seat.facing), h: seat.y - pos.y, k: 0, goal: 1 };
    }
    scanT = 0;
    wake();
  };
  const jump = () => {
    if (!on || sit || !grounded) return;
    vy = 3.9 * s;
    grounded = false;
    wake();
  };

  // Ketuk dua kali: pindah ke titik lantai yang ditunjuk (juga jalan keluar bila terkurung dinding).
  const teleport = (at: { x: number; y: number; w: number; h: number }) => {
    ray.setFromCamera(new THREE.Vector2((at.x / at.w) * 2 - 1, -(at.y / at.h) * 2 + 1), camera);
    const from = ray.ray.origin.clone(), dir = ray.ray.direction.clone();
    const limit = view === "top" ? clip.constant : Infinity;
    let to: THREE.Vector3 | null = null;
    let seen = false;
    for (const h of cast(from, dir, span * 20, true)) {
      if (h.point.y > limit) continue; // bagian yang terpotong di tampak atas tidak terlihat, jadi dilewati
      seen = true;
      // Hanya permukaan datar yang dilihat dari atas. Dinding, kaca, dan plafon diabaikan, tidak ditembus.
      if (dir.y < 0 && normalY(h) > 0.7) to = h.point.clone();
      break;
    }
    if (!seen && dir.y < -0.01) {
      const t = (ground - from.y) / dir.y;
      if (t > 0 && t < span * 20) to = from.addScaledVector(dir, t);
    }
    if (!to) return;
    sit = null;
    pos.copy(to);
    floorNow = viewY = pos.y;
    vy = 0;
    grounded = true;
    boom = Math.min(boom, 1.2 * s);
    wake();
  };

  // Mendatangi benda: titik berdiri yang lapang, selantai dengan bendanya, dan pandangannya tidak terhalang dinding.
  const visit = (at: [number, number, number], radius: number, floor: number) => {
    if (!on) return;
    const [x, y, z] = at;
    const clear = (px: number, py: number, pz: number) => {
      if (cast(B.set(px, py + 0.1 * s, pz), UP, 1.7 * s).length) return false;
      for (let i = 0; i < 8; i++) {
        C.set(Math.sin((i * Math.PI) / 4), 0, Math.cos((i * Math.PI) / 4));
        if (cast(B.set(px, py + knee, pz), C, 0.3 * s).length || cast(B.set(px, py + 1.05 * s, pz), C, 0.3 * s).length) return false;
      }
      B.set(px, py + setup.eye, pz);
      const far = C.set(x, y, z).sub(B).length();
      return far < 0.01 || !cast(B, C.divideScalar(far), Math.max(far - radius - 0.1 * s, 0.01)).length;
    };
    const stand = (tight: boolean): boolean => {
      for (const gap of [0.9, 1.3, 1.9, 2.8]) for (let i = 0; i < 16; i++) {
        const a = yaw + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 8), r = radius + gap * s;
        const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r, py = floorAt(px, floor + 0.1 * s, pz);
        if (cols.length && (Math.abs(py - floor) > 0.35 * s || (tight && !clear(px, py, pz)))) continue;
        pos.set(px, cols.length ? py : floor, pz);
        facing = yaw = a;
        return true;
      }
      return false;
    };
    if (!stand(true) && !stand(false)) return;
    sit = null;
    vy = 0;
    grounded = true;
    floorNow = viewY = pos.y;
    boom = Math.min(boom, 1.2 * s);
    clip.constant = pos.y + 2.05 * s;
    if (view === "third") yaw -= 0.6; // kamera agak menyamping supaya bendanya tidak tertutup avatar
    pitch = view === "first" ? clampPitch(Math.atan2(y - pos.y - setup.eye, Math.hypot(x - pos.x, z - pos.z))) : -0.18;
    wake();
  };

  // Penunjuk: satu jari/mouse menyeret untuk menoleh, dua jari mencubit untuk jarak kamera.
  const points = new Map<number, { x: number; y: number }>();
  let pinch = 0, tap = { t: 0, x: 0, y: 0 }, downAt = { t: 0, x: 0, y: 0, moved: false };
  const zoom = (factor: number) => {
    if (view === "top") topDist = clamp(topDist * factor, 3 * s, Math.max(40 * s, span * 2));
    else if (view === "third") boomWant = clamp(boomWant * factor, 1.2 * s, 9 * s);
    wake();
  };
  const onDown = (e: PointerEvent) => {
    if (!on) return;
    const at = pointIn(canvas, e);
    points.set(e.pointerId, { x: at.x, y: at.y });
    try { canvas.setPointerCapture(e.pointerId); } catch { /* penunjuk sudah lepas */ }
    if (points.size === 1) downAt = { t: performance.now(), x: at.x, y: at.y, moved: false };
    if (points.size === 2) { const [p, q] = [...points.values()]; pinch = Math.hypot(p.x - q.x, p.y - q.y); }
  };
  const onMove = (e: PointerEvent) => {
    const p = points.get(e.pointerId);
    if (!on || !p) return;
    const at = pointIn(canvas, e);
    const dx = at.x - p.x, dy = at.y - p.y;
    p.x = at.x;
    p.y = at.y;
    if (points.size === 2) {
      const [a, b] = [...points.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch > 0 && d > 0) zoom(pinch / d);
      pinch = d;
      return;
    }
    if (Math.hypot(at.x - downAt.x, at.y - downAt.y) > 8) downAt.moved = true;
    yaw -= dx * 0.005;
    if (view === "top") topPitch = clamp(topPitch - dy * 0.004, -1.5, -0.6);
    else pitch = view === "first" ? clampPitch(pitch - dy * 0.004) : clamp(pitch - dy * 0.004, -1.3, 0.55);
    wake();
  };
  const onUp = (e: PointerEvent) => {
    if (!points.delete(e.pointerId)) return;
    pinch = 0;
    if (!on || points.size || e.type === "pointercancel" || downAt.moved) return;
    const now = performance.now(), at = pointIn(canvas, e);
    if (now - downAt.t > 350) return;
    if (now - tap.t < 380 && Math.hypot(at.x - tap.x, at.y - tap.y) < 28) { tap.t = 0; teleport(at); }
    else tap = { t: now, x: at.x, y: at.y };
  };
  const onWheel = (e: WheelEvent) => {
    if (!on) return;
    e.preventDefault();
    zoom(Math.exp(clamp(e.deltaY, -120, 120) * 0.0016));
  };
  const onKey = (e: KeyboardEvent) => {
    if (!on) return;
    const move = KEYS[e.code];
    // Melepas tombol selalu dihitung, juga saat fokus di kotak teks atau Ctrl ditahan, supaya avatar tidak terus berjalan.
    if (e.type !== "keydown") {
      if (e.key === "Shift") shift = false;
      else if (move) held.delete(move);
      else return;
      return wake();
    }
    // macOS tidak mengirim keyup untuk tombol lain selama Cmd ditahan.
    if (e.metaKey) held.clear();
    if (isEditable(e.target) || e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.key === "Shift") { shift = true; wake(); return; }
    if (move) {
      e.preventDefault();
      held.add(move);
      return wake();
    }
    if (e.repeat) return;
    if (e.code === "Space" || e.code === "Enter") { if (isButton(e.target)) return; e.preventDefault(); return e.code === "Space" ? jump() : act(); }
    if (e.code === "KeyE" || e.code === "KeyF") return act();
    if (e.code === "KeyV" || e.code === "KeyC") return setView(VIEWS[(VIEWS.indexOf(view) + 1) % VIEWS.length]);
  };
  const onBlur = () => { held.clear(); shift = false; };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKey);
  window.addEventListener("blur", onBlur);

  const prepare = async () => {
    if (!ready) await (building ??= build());
    return !dead && cols.length > 0;
  };
  const stop = () => {
    want = false; // membatalkan start() yang masih menyiapkan tabrakan
    if (!on) return;
    on = false;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    held.clear();
    points.clear();
    stickX = stickY = 0;
    shift = false;
    for (const d of doors) { d.k = d.goal = 0; poseDoor(d); }
    renderer.clippingPlanes = [];
    scene.fog = null;
    lightScene(false);
    if (avatar) { scene.remove(avatar.root, avatar.blob); }
    if (sky) scene.remove(sky.dome);
    probes?.clear();
    if (baked && scene.environment) setSky(room, scene.environment);
    ctx.framed(false);
    if (plain) scene.remove(plain);
    camera.near = saved.near;
    camera.fov = saved.fov;
    camera.updateProjectionMatrix();
    canvas.classList.remove("walking");
    view = "third";
    prompt = null;
  };

  return {
    get on() { return on; },
    async start() {
      if (on || dead) return;
      want = true;
      await prepare();
      if (dead || on || !want) return;
      on = true;
      sky ??= createSky(sunDir, baked !== null);
      avatar ??= createAvatar(s);
      if (baked && fine && !probes) probes = createProbes({
        renderer, scene, room, unit: s, cast,
        hide() {
          const shown = [avatar!.root, avatar!.blob].filter((o) => o.visible);
          for (const o of shown) o.visible = false;
          sky!.disc(false);
          return () => { for (const o of shown) o.visible = true; sky!.disc(true); };
        },
      });
      if (!plain) {
        const r = Math.max(90 * s, span * 5);
        plain = new THREE.Mesh(new THREE.CircleGeometry(r, 48), new THREE.MeshStandardMaterial({ color: sky.ground, roughness: 1, envMap: baked ? scene.environment : null, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }));
        plain.rotation.x = -Math.PI / 2;
        plain.position.set((box.min.x + box.max.x) / 2, ground - 0.02 * s, (box.min.z + box.max.z) / 2);
        plain.receiveShadow = true;
        plain.userData.r = r;
      }
      const r = plain.userData.r as number;
      scene.fog = new THREE.Fog(sky.horizon, r * 0.3, r * 0.98);
      scene.add(sky.dome, plain, avatar.root, avatar.blob);
      ctx.framed(true);
      saved.near = camera.near;
      saved.fov = camera.fov;
      camera.near = Math.min(saved.near, 0.08 * s);
      camera.fov = FOV.third;
      camera.updateProjectionMatrix();
      lightScene(true);
      view = "third";
      renderer.clippingPlanes = [];
      spawn();
      canvas.classList.add("walking");
      canvas.focus({ preventScroll: true });
      scanT = 0;
      emit();
      wake();
    },
    stop,
    press(move, down) {
      if (!on) return;
      if (down) held.add(move); else held.delete(move);
      wake();
    },
    stick(x, y) {
      if (!on) return;
      stickX = clamp(x, -1, 1);
      stickY = clamp(y, -1, 1);
      wake();
    },
    act,
    jump,
    view: setView,
    respawn() {
      if (!on) return;
      spawn();
      wake();
    },
    visit,
    where: () => [pos.x, pos.y, pos.z],
    redraw: () => { if (on) wake(); },
    unit: s,
    prepare,
    sync,
    dispose() {
      stop();
      dead = true;
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", onBlur);
      for (const g of built) g.boundsTree = undefined;
      avatar?.dispose();
      sky?.dispose();
      probes?.dispose();
      if (plain) { plain.geometry.dispose(); (plain.material as THREE.Material).dispose(); }
      solidMat.dispose();
    },
  };
}

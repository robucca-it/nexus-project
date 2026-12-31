// Penampil model 3D (GLB) dengan Three.js. Dimuat dinamis hanya di halaman Model 3D supaya
// halaman lain tidak ikut membawa Three.js. Menggambar hanya saat kamera berubah (tanpa putaran
// animasi), jadi tidak menguras baterai saat model sekadar ditampilkan. Tur 3D (tourScene3d.ts)
// memutar animasi hanya selama avatar atau kamera bergerak.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { createObjects, type Added, type At, type Objects } from "./added3d";
import { applyBaked } from "./bakedLight3d";
import type { Catalog, Span } from "./benda3d";
import { covers, norm, type Edit, type Edits, type Move as Shift, type Part } from "./edit3d";
import { createEditor, type Editor } from "./editor3d";
import { createInspector, onTap, type Inspector, type Labels } from "./inspect3d";
import { createMover, type HoldState, type Mover } from "./mover3d";
import { pointIn } from "./stageFull";
import { createTour, type Move, type Tour, type TourState } from "./tourScene3d";
import type { View } from "./tour3d";
import { m } from "../i18n.ts";

export type { Added, At, HoldState, Move, TourState, View };
export type ModelHandle = {
  dispose(): void;
  reset(): void;
  /** Masuk atau keluar Tur 3D. Masuk pertama kali menyiapkan tabrakan dulu (bisa beberapa detik). */
  tour(on: boolean): Promise<void>;
  press(move: Move, down: boolean): void;
  stick(x: number, y: number): void;
  act(): void;
  jump(): void;
  view(v: View): void;
  /** Data benda di model. Untuk GLB tanpa data benda, disusun dari nama komponennya saat pertama kali diminta. */
  catalog(): Catalog | null;
  /** Lantai bangunan bila model membawanya (tanpa menyusun katalog dari nama komponen). */
  floors(): Catalog["floors"];
  /** Menyorot benda terpilih dengan ukurannya, dan benda lain (mis. semua yang sama) dengan warna kedua. `bare` = garis tepi saja. */
  mark(id: number | null, others?: number[], labels?: Labels, bare?: boolean): void;
  /** Mendatangi benda: kamera mendekat, atau avatar berdiri di depannya saat tur. */
  goTo(id: number): void;
  preview(id: number, out: HTMLCanvasElement, yaw: number, pitch: number): void;
  /** Alat ukur. Selama menyala, ketukan menaruh titik ukur dan tidak memilih benda. null = mati. */
  ruler(label: ((s: Span) => string) | null): void;
  /** Mode putar: memotong model di atas satu lantai supaya isinya terlihat. null = utuh. */
  floor(index: number | null): void;
  /** Bagian tiap benda yang bisa diwarnai sendiri. */
  parts(ids: number[]): Map<number, Part[]>;
  /** Mewarnai dan memindah benda di layar; null = kembali seperti di file desain. Menyimpannya tugas pemanggil. */
  edit(patch: [number, Edit | null][]): void;
  /** Mode pindah: benda ini diseret, diputar, atau digeser lewat keyboard sampai `drop` dipanggil. */
  hold(id: number, seats: number[], edits: Edits, tell: (s: HoldState) => void, end: (save: boolean) => void): void;
  holdSeats(ids: number[]): void;
  turn(rad: number): void;
  lift(metres: number): void;
  /** Keluar dari mode pindah dan memberikan letak barunya. */
  drop(): [number, Shift | undefined][];
  /** Menambah benda dari GLB lain. `at` null = di depan avatar, atau di tengah pandangan. Hasilnya nomor bendanya; pesan galatnya layak ditampilkan. */
  add(o: Omit<Added, "at"> & { at: At | null }): Promise<number>;
  /** Letak dasar benda tambahan, sebelum perubahannya diterapkan. */
  addedAt(id: number): At;
  refit(id: number, to: { height?: number; at?: At }, edit: Edit | undefined): void;
  remove(id: number): void;
  /** Lebar dan tinggi yang tertutup panel di kanan dan bawah: pusat gambar bergeser ke sisa ruangnya. */
  aside(right: number, bottom: number): void;
};
type Callbacks = {
  onProgress(loaded: number, total: number): void; onReady(): void; onError(message: string): void; onTour(state: TourState): void;
  /** Benda di titik yang diketuk, dari yang terdepan. Kosong = tidak kena benda. */
  onPick(ids: number[]): void;
  onMeasure(points: number, span: Span | null): void;
  onFloor(index: number | null): void;
};
const HEAD_ROOM = 2.2; // tinggi potongan di atas lantai: perabot dan pintu terlihat, plafon dan lantai atas tidak

function explain(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (/draco/i.test(text)) return m("Model ini memakai kompresi Draco yang belum didukung. Ekspor ulang tanpa kompresi Draco.", "This model uses Draco compression, which is not supported. Export it again without Draco compression.");
  if (/fetch|network|load|http|40\d|50\d/i.test(text)) return m("Model gagal diunduh. Periksa koneksi, lalu muat ulang halaman.", "The model could not be downloaded. Check your connection and reload the page.");
  return m("File ini tidak dapat dibuka sebagai GLB.", "This file could not be opened as GLB.");
}

function triangles(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => {
    const g = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).geometry : null;
    if (g) n += (g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3;
  });
  return n;
}

function free(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
      mat.dispose();
    }
  });
}

export function mountModel(canvas: HTMLCanvasElement, src: string, cb: Callbacks): ModelHandle {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    cb.onError(m("Peramban ini tidak mendukung tampilan 3D (WebGL).", "This browser does not support 3D (WebGL)."));
    return { dispose() {}, reset() {}, async tour() {}, press() {}, stick() {}, act() {}, jump() {}, view() {}, catalog: () => null, floors: () => [], mark() {}, goTo() {}, preview() {}, ruler() {}, floor() {}, parts: () => new Map(), edit() {}, hold() {}, holdSeats() {}, turn() {}, lift() {}, drop: () => [], add: () => Promise.reject(new Error()), addedAt: () => [0, 0, 0, 0], refit() {}, remove() {}, aside() {} };
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Neutral: warna material model tampil mendekati aslinya (ACES memucatkan warna jenuh).
  renderer.toneMapping = THREE.NeutralToneMapping;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = env;
  scene.environmentIntensity = 0.7;
  const sun = new THREE.DirectionalLight(0xffffff, 0.9);
  sun.position.set(4, 8, 5);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 1000);
  const controls = new OrbitControls(camera, canvas);
  let dead = false;
  let model: THREE.Object3D | null = null;
  const home = { position: new THREE.Vector3(3, 2, 3), target: new THREE.Vector3(), near: 0.1 };

  let tour: Tour | null = null;
  let inspector: Inspector | null = null, editor: Editor | null = null, objects: Objects | null = null, mover: Mover | null = null, quick = false, floorCut: number | null = null, ruling: ((s: Span) => string) | null = null, glide = 0;
  const section = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);

  const draw = () => { if (!dead) renderer.render(scene, camera); };
  /** Setelah isi adegan berubah: tur menggambar lewat animasinya sendiri. */
  const redraw = () => (tour?.on ? tour.redraw() : draw());
  let cover = [0, 0], sliding = 0;
  const shift = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (cover[0] || cover[1]) camera.setViewOffset(w, h, cover[0] / 2, cover[1] / 2, w, h);
    else { camera.clearViewOffset(); camera.updateProjectionMatrix(); }
  };
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const aside = (right: number, bottom: number) => {
    const from = cover, t0 = performance.now();
    cancelAnimationFrame(sliding);
    const step = () => {
      if (dead) return;
      const k = calm() ? 1 : Math.min(1, (performance.now() - t0) / 220), e = 1 - (1 - k) ** 3;
      cover = k < 1 ? [from[0] + (right - from[0]) * e, from[1] + (bottom - from[1]) * e] : [right, bottom];
      shift();
      redraw();
      if (k < 1) sliding = requestAnimationFrame(step);
    };
    step();
  };
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    shift();
    draw();
  };
  const reset = () => {
    if (tour?.on) return tour.respawn();
    cancelAnimationFrame(glide);
    cut(null);
    camera.position.copy(home.position);
    controls.target.copy(home.target);
    controls.update();
    draw();
  };
  // Potongan mendatar mode putar. `top` = benda yang harus tetap terlihat walau lebih tinggi dari potongannya.
  const cut = (index: number | null, top = -Infinity) => {
    const level = index === null ? undefined : inspector?.catalog.floors[index]?.level;
    if (level !== undefined) section.constant = Math.max(level + HEAD_ROOM, top + 0.05);
    renderer.clippingPlanes = level === undefined ? [] : [section];
    const now = level === undefined ? null : index;
    if (now !== floorCut) cb.onFloor((floorCut = now));
  };
  const goTo = (id: number) => {
    const b = inspector?.box(id), it = inspector?.catalog.items[id - 1];
    if (!b || !it) return;
    const [x, y, z] = b.center, [w, h, d] = b.size, floor = inspector!.catalog.floors[it.floor]?.level ?? y - h / 2 - it.base / 100;
    if (tour?.on) {
      // Benda besar (dinding, atap, bangku panjang): datangi bagiannya yang terdekat, bukan pusatnya.
      const c = Math.cos(b.angle), s = Math.sin(b.angle), [px, , pz] = tour.where();
      const a = (px - x) * c - (pz - z) * s, e = (px - x) * s + (pz - z) * c, big = Math.hypot(w, d) > 4;
      const na = big ? Math.min(w / 2, Math.max(-w / 2, a)) : 0, ne = big ? Math.min(d / 2, Math.max(-d / 2, e)) : 0;
      const eye = Math.min(y + h / 2, Math.max(y - h / 2, floor + 1.2));
      return tour.visit([x + na * c + ne * s, big ? eye : y, z - na * s + ne * c], big ? 0 : Math.hypot(w, d) / 2, floor);
    }
    if (inspector!.catalog.floors.length) cut(it.floor, y + h / 2);
    const reach = Math.max(Math.hypot(w, h, d) / 2, 0.15), far = (reach / Math.tan((camera.fov * Math.PI) / 360)) * 1.9 + home.near * 2;
    const to = new THREE.Vector3(x, y, z), from = { p: camera.position.clone(), t: controls.target.clone() }, t0 = performance.now();
    // Arah pandang sekarang dipertahankan; bila bendanya tertutup tiang atau dinding, kamera bergeser sampai terlihat.
    const [dx, , dz] = from.p.clone().sub(from.t).toArray(), way = Math.hypot(dx, dz) < 1e-3 ? Math.PI / 4 : Math.atan2(dx, dz);
    const seat = (turn: number, lift: number) => to.clone().add(new THREE.Vector3().setFromSphericalCoords(far, Math.PI / 2 - lift, way + turn));
    const spots = [0.7, 1.1].flatMap((lift) => [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, Math.PI].map((turn) => seat(turn, lift)));
    const end = spots.find((p) => inspector!.sees(p, id)) ?? spots[0];
    const time = calm() ? 0 : 450;
    cancelAnimationFrame(glide);
    const step = () => {
      if (dead || tour?.on) return;
      const k = time ? Math.min(1, (performance.now() - t0) / time) : 1, e = 1 - (1 - k) ** 3;
      camera.position.lerpVectors(from.p, end, e);
      controls.target.lerpVectors(from.t, to, e);
      controls.update();
      draw();
      if (k < 1) glide = requestAnimationFrame(step);
    };
    step();
  };

  /** Tempat benda baru: di lantai yang kosong, menghadap kamera, sejajar sumbu bangunan. `r` = setengah lebar bendanya, `h` = tingginya. */
  const spot = (r: number, h: number): At => {
    const { stock, floors, catalog } = inspector!, on = tour!.on, p = new THREE.Vector3(), eye = new THREE.Vector3(), way = new THREE.Vector3(), any = () => true;
    const flat = (id: number) => id > 0 && catalog.kinds[catalog.items[id - 1].kind].shape === "flat";
    let top: number, foot: number | null = null;
    if (on) {
      camera.getWorldDirection(way).setY(0);
      if (way.lengthSq() < 1e-6) way.set(0, 0, -1);
      eye.fromArray(tour!.where());
      foot = eye.y;
      top = foot + 1.5;
      eye.y += 1;
      p.copy(eye).addScaledVector(way.normalize(), r + 1.2);
    } else {
      if (floors.length && floorCut === null) cut(0); // tanpa potongan, yang di tengah pandangan adalah atapnya
      p.copy(inspector!.pick(0, 0)?.point ?? controls.target);
      top = floorCut === null ? p.y + 0.05 : floors[floorCut].level + HEAD_ROOM - 0.1;
    }
    const down = (x: number, z: number, ok: (id: number) => boolean) => stock.probe(new THREE.Vector3(x, top, z), new THREE.Vector3(0, -1, 0), 4, ok);
    /** Tinggi lantai di titik ini bila bendanya muat di sana, tanpa menembus dinding atau benda lain. */
    const room = (x: number, z: number): number | null => {
      const hit = down(x, z, any);
      if (!hit || !flat(hit.id)) return null;
      const from = new THREE.Vector3(x, 0, z), y = hit.point.y;
      if (on && Math.hypot(x - eye.x, z - eye.z) < r + 0.4) return null;
      for (const up of h > 1 ? [0.3, 1] : [h / 2]) {
        from.y = y + up;
        for (let k = 0; k < 8; k++) if (stock.probe(from, way.set(Math.cos((k * Math.PI) / 4), 0, Math.sin((k * Math.PI) / 4)), r + 0.05, any)) return null;
      }
      if (on) { way.copy(from).sub(eye); const far = way.length(); if (stock.probe(eye, way.normalize(), far, any)) return null; } // di balik dinding
      return y;
    };
    const quarter = Math.PI / 2;
    const at = (x: number, y: number, z: number): At => [x, y, z, norm(Math.round(Math.atan2(camera.position.x - x, camera.position.z - z) / quarter) * quarter)];
    if (floors.length) for (let ring = 0; ring <= (on ? 4 : 16); ring += 0.8) {
      const n = Math.max(1, Math.min(16, Math.round(ring * 8)));
      for (let k = 0; k < n; k++) {
        const x = p.x + ring * Math.cos((k / n) * 2 * Math.PI), z = p.z + ring * Math.sin((k / n) * 2 * Math.PI), y = room(x, z);
        if (y !== null) return at(x, y, z);
      }
    }
    return at(p.x, down(p.x, p.z, floors.length ? flat : any)?.point.y ?? foot ?? p.y, p.z); // tidak ada tempat kosong: pengguna yang menggesernya
  };

  // Ketukan memilih benda. Saat tur, ketuk dua kali berarti pindah, jadi ketukan di lantai ditahan sebentar.
  let first = { t: 0, x: 0, y: 0 }, late: ReturnType<typeof setTimeout> | undefined;
  const offTap = onTap(canvas, (e) => pointIn(canvas, e), (at, now) => {
    if (!inspector || mover?.on) return; // selama memindah, ketukan tidak memilih benda lain
    clearTimeout(late);
    if (tour?.on && now - first.t < 380 && Math.hypot(at.x - first.x, at.y - first.y) < 28) { first.t = 0; if (!ruling) cb.onPick([]); return; }
    first = { t: now, x: at.x, y: at.y };
    const hit = inspector.pick((at.x / at.w) * 2 - 1, 1 - (at.y / at.h) * 2);
    if (ruling) {
      if (!hit) return;
      const span = inspector.addPoint(hit.point, ruling);
      cb.onMeasure(span ? 2 : 1, span);
      return redraw();
    }
    const ids = hit?.ids ?? [], c = inspector.catalog;
    const ground = !ids.length || c.kinds[c.items[ids[0] - 1].kind].shape === "flat";
    if (tour?.on && ground) late = setTimeout(() => { if (!dead) cb.onPick(ids); }, 390);
    else cb.onPick(ids);
  });

  const setTour = async (on: boolean) => {
    if (!tour || (on && tour.on)) return;
    if (on) {
      cancelAnimationFrame(glide);
      cut(null);
      controls.enabled = false;
      try {
        await tour.start();
      } finally {
        if (dead || !tour.on) controls.enabled = true;
      }
    } else {
      // Juga saat tur masih disiapkan: stop() membatalkan start() yang belum selesai.
      const was = tour.on;
      tour.stop();
      controls.enabled = true;
      if (was) reset();
    }
  };
  controls.addEventListener("change", draw);
  controls.addEventListener("start", () => cancelAnimationFrame(glide));
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.load(
    src,
    (gltf) => {
      if (dead) return free(gltf.scene);
      const box = new THREE.Box3().setFromObject(gltf.scene);
      if (box.isEmpty()) return cb.onError(m("Model ini kosong.", "This model is empty."));
      model = gltf.scene;
      scene.add(model);
      // Lantai dan dinding bertekstur tetap tajam saat dilihat menyamping.
      const sharp = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      model.traverse((o) => {
        const map = ((o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined)?.map;
        if (map instanceof THREE.Texture) map.anisotropy = sharp;
      });
      inspector = createInspector({ renderer, scene, camera, model });
      const baked = applyBaked(model);
      if (baked) {
        renderer.toneMappingExposure = baked.exposure;
        sun.color.copy(baked.sunColor);
        sun.position.copy(baked.sunDir).multiplyScalar(10);
      }
      // Bingkai seluruh model: jarak dari ukuran terbesar, batas dekat/jauh mengikuti skala model.
      const size = box.getSize(new THREE.Vector3());
      const span = Math.max(size.x, size.y, size.z) || 1;
      const distance = (span / (2 * Math.tan((camera.fov * Math.PI) / 360))) * 1.5;
      box.getCenter(home.target);
      home.position.copy(home.target).add(new THREE.Vector3(1, 0.65, 1).normalize().multiplyScalar(distance));
      camera.near = home.near = distance / 200;
      camera.far = distance * 50;
      controls.maxDistance = distance * 10;
      tour = createTour({ renderer, scene, camera, canvas, sun, model, box, triangles: triangles(model), baked, onState: cb.onTour });
      editor = createEditor(model, inspector);
      objects = createObjects({ model, inspector, editor, load: async (from) => {
        const { scene: root } = await loader.loadAsync(from).catch((e) => { throw new Error(explain(e)); });
        root.traverse((o) => { const map = ((o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined)?.map; if (map) map.anisotropy = sharp; });
        return root;
      } });
      mover = createMover({ canvas, camera, inspector, editor, unit: tour.unit, quick: () => quick, changed: () => { tour?.sync(); redraw(); } });
      camera.updateProjectionMatrix();
      resize();
      reset();
      cb.onReady();
    },
    (e) => { if (!dead) cb.onProgress(e.loaded, e.total); },
    (e) => { if (!dead) cb.onError(explain(e)); },
  );

  return {
    reset,
    tour: setTour,
    press: (move, down) => tour?.press(move, down),
    stick: (x, y) => tour?.stick(x, y),
    act: () => tour?.act(),
    jump: () => tour?.jump(),
    view: (v) => tour?.view(v),
    catalog: () => inspector?.catalog ?? null,
    floors: () => inspector?.floors ?? [],
    mark: (id, others, labels, bare) => { inspector?.mark(id, others, labels, bare); redraw(); },
    goTo,
    preview(id, out, yaw, pitch) {
      inspector?.preview(id, out, yaw, pitch);
      draw(); // kanvas baru saja dipakai untuk pratinjau: gambar utama dipulihkan sebelum tampil di layar
    },
    ruler(label) {
      ruling = label;
      inspector?.clearPoints();
      canvas.classList.toggle("ruling", label !== null);
      redraw();
    },
    parts: (ids) => editor?.parts(ids) ?? new Map(),
    edit(patch) { editor?.apply(patch); tour?.sync(); redraw(); },
    hold(id, seats, edits, tell, end) {
      mover?.start(id, seats, edits, tell, end);
      // Indeks tabrakan membuat jarak ke dinding dan lantai bisa dihitung selama benda digeser.
      void tour?.prepare().then((ok) => { quick = ok && !dead; });
    },
    holdSeats: (ids) => mover?.seats(ids),
    turn: (rad) => mover?.turn(rad),
    lift: (metres) => mover?.lift(metres),
    drop() {
      const at = mover?.stop() ?? [];
      // Benda yang diletakkan tepat di tempat avatar berdiri: avatar bergeser ke sampingnya supaya tidak terkurung.
      if (tour?.on) {
        const [x, y, z] = tour.where(), on = at.find(([id]) => { const b = inspector?.box(id); return b && covers(b, x, z, 0.1) && b.center[1] - b.size[1] / 2 < y + 1.5 && b.center[1] + b.size[1] / 2 > y + 0.3; });
        if (on) goTo(on[0]);
      }
      return at;
    },
    async add(o) {
      if (!objects) throw new Error();
      const at = o.at ?? spot((Math.max(...(await objects.ready(o.src))) / 2) * o.height, o.height);
      const id = await objects.add({ src: o.src, name: o.name, height: o.height, at });
      tour?.sync();
      if (!o.at && !tour?.on) goTo(id); else redraw();
      return id;
    },
    addedAt: (id) => objects!.at(id),
    refit(id, to, edit) { objects?.refit(id, to, edit); tour?.sync(); redraw(); },
    remove(id) { inspector?.mark(null); objects?.remove(id); tour?.sync(); redraw(); },
    aside,
    floor(index) { if (!tour?.on) { cut(index); draw(); } },
    dispose() {
      dead = true;
      cancelAnimationFrame(glide);
      cancelAnimationFrame(sliding);
      clearTimeout(late);
      offTap();
      mover?.dispose();
      inspector?.dispose();
      tour?.dispose();
      editor?.dispose();
      objects?.dispose();
      ro.disconnect();
      controls.dispose();
      if (model) free(model);
      env.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}

// Penampil model 3D (GLB) dengan Three.js. Dimuat dinamis hanya di halaman Model 3D supaya
// halaman lain tidak ikut membawa Three.js. Menggambar hanya saat kamera berubah (tanpa putaran
// animasi), jadi tidak menguras baterai saat model sekadar ditampilkan. Tur 3D (tourScene3d.ts)
// memutar animasi hanya selama avatar atau kamera bergerak.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { applyBaked } from "./bakedLight3d";
import { createTour, type Move, type Tour, type TourState } from "./tourScene3d";
import type { View } from "./tour3d";
import { m } from "../i18n.ts";

export type { Move, TourState, View };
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
};
type Callbacks = { onProgress(loaded: number, total: number): void; onReady(): void; onError(message: string): void; onTour(state: TourState): void };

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
    return { dispose() {}, reset() {}, async tour() {}, press() {}, stick() {}, act() {}, jump() {}, view() {} };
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

  const draw = () => { if (!dead) renderer.render(scene, camera); };
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    draw();
  };
  const reset = () => {
    if (tour?.on) return tour.respawn();
    camera.position.copy(home.position);
    controls.target.copy(home.target);
    controls.update();
    draw();
  };
  const setTour = async (on: boolean) => {
    if (!tour || (on && tour.on)) return;
    if (on) {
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
    dispose() {
      dead = true;
      tour?.dispose();
      ro.disconnect();
      controls.dispose();
      if (model) free(model);
      env.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}

// Penampil model 3D (GLB) dengan Three.js. Dimuat dinamis hanya di halaman Model 3D supaya
// halaman lain tidak ikut membawa Three.js. Menggambar hanya saat kamera berubah (tanpa putaran
// animasi), jadi tidak menguras baterai saat model sekadar ditampilkan. Mode jalan memutar
// animasi hanya selama tombol gerak ditekan.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clampPitch, forward, right, walkSetup, type WalkSetup } from "./walk3d";
import { m } from "../i18n.ts";

export type Move = "fwd" | "back" | "left" | "right";
export type ModelHandle = {
  dispose(): void;
  reset(): void;
  walk(on: boolean): void;
  press(move: Move, down: boolean): void;
};
// Di atas batas ini tabrakan dinding dan ikut lantai dimatikan: raycast tanpa indeks ruang
// terlalu berat untuk model generate yang bisa jutaan segitiga.
const MAX_COLLIDE_TRIS = 400_000;
const KEYS: Record<string, Move> = {
  KeyW: "fwd", ArrowUp: "fwd", KeyS: "back", ArrowDown: "back",
  KeyA: "left", ArrowLeft: "left", KeyD: "right", ArrowRight: "right",
};
type Callbacks = { onProgress(loaded: number, total: number): void; onReady(): void; onError(message: string): void };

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

// Salinan model khusus raycast: geometri dipakai bersama, material dua sisi, karena model
// arsitektur (SketchUp) sering punya bidang satu sisi dengan arah normal tidak konsisten dan
// raycast Three.js mengikuti sisi material.
function collider(root: THREE.Object3D, material: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    const c = new THREE.Mesh(m.geometry, material);
    c.matrixAutoUpdate = false;
    c.matrix.copy(m.matrixWorld);
    c.matrixWorld.copy(m.matrixWorld);
    group.add(c);
  });
  return group;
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
    return { dispose() {}, reset() {}, walk() {}, press() {} };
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

  // Mode jalan: kamera di tinggi mata, seret untuk menoleh, WASD/panah atau tombol untuk bergerak.
  let walking = false;
  let setup: WalkSetup | null = null;
  let ground = 0; // dasar model, dipakai bila di bawah kaki tidak ada lantai
  let collide = false;
  let solid: THREE.Group | null = null;
  const solidMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  let yaw = 0, pitch = 0;
  const held = new Set<Move>();
  let run = false;
  let frame = 0, last = 0;
  let drag: { id: number; x: number; y: number } | null = null;
  const ray = new THREE.Raycaster();
  const DOWN = new THREE.Vector3(0, -1, 0);
  const tmp = new THREE.Vector3(), dir = new THREE.Vector3();

  const draw = () => { if (!dead) renderer.render(scene, camera); };
  const aim = () => {
    camera.rotation.set(pitch, yaw, 0, "YXZ");
    draw();
  };
  const hit = (from: THREE.Vector3, to: THREE.Vector3, far: number): number | null => {
    if (!solid) return null;
    ray.set(from, to);
    ray.far = far;
    return ray.intersectObject(solid, true)[0]?.distance ?? null;
  };
  // Sinar tabrakan dan lantai berangkat dari setinggi satu anak tangga di atas kaki: anak tangga
  // bisa dinaiki, meja/sofa/dinding menghalangi, dan permukaan meja tidak dianggap lantai.
  const knee = () => tmp.copy(camera.position).setY(camera.position.y - setup!.eye + setup!.step);
  // Geser satu sumbu kalau tidak menabrak apa pun.
  const slide = (dx: number, dz: number) => {
    if (!setup || (!dx && !dz)) return;
    const len = Math.hypot(dx, dz);
    if (collide) {
      dir.set(dx / len, 0, dz / len);
      const d = hit(knee(), dir, len + setup.radius);
      if (d !== null) return;
    }
    camera.position.x += dx;
    camera.position.z += dz;
  };
  const settle = (dt: number) => {
    if (!setup) return;
    let floor = ground;
    if (collide) {
      const d = hit(knee(), DOWN, setup.eye * 4);
      if (d !== null) floor = tmp.y - d;
    }
    const want = floor + setup.eye;
    camera.position.y += (want - camera.position.y) * Math.min(1, dt * 10);
  };
  const tick = (now: number) => {
    frame = 0;
    if (dead || !walking || !setup || !held.size) return;
    const dt = Math.min((now - (last || now)) / 1000, 0.1);
    last = now;
    const step = setup.speed * (run ? 2.2 : 1) * dt;
    const [fx, fz] = forward(yaw), [rx, rz] = right(yaw);
    let mx = 0, mz = 0;
    if (held.has("fwd")) { mx += fx; mz += fz; }
    if (held.has("back")) { mx -= fx; mz -= fz; }
    if (held.has("right")) { mx += rx; mz += rz; }
    if (held.has("left")) { mx -= rx; mz -= rz; }
    const len = Math.hypot(mx, mz);
    if (len) {
      slide((mx / len) * step, 0);
      slide(0, (mz / len) * step);
    }
    settle(dt);
    draw();
    frame = requestAnimationFrame(tick);
  };
  const press = (move: Move, down: boolean) => {
    if (down) held.add(move); else held.delete(move);
    if (walking && held.size && !frame) { last = 0; frame = requestAnimationFrame(tick); }
  };
  const onKey = (e: KeyboardEvent) => {
    if (!walking) return;
    if (e.key === "Shift") run = e.type === "keydown";
    const move = KEYS[e.code];
    if (!move || e.altKey || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    press(move, e.type === "keydown");
  };
  const onDown = (e: PointerEvent) => {
    if (!walking || drag) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    yaw -= (e.clientX - drag.x) * 0.004;
    pitch = clampPitch(pitch - (e.clientY - drag.y) * 0.004);
    drag.x = e.clientX;
    drag.y = e.clientY;
    aim();
  };
  const onUp = (e: PointerEvent) => { if (drag && e.pointerId === drag.id) drag = null; };
  const onBlur = () => { held.clear(); run = false; };
  canvas.addEventListener("keydown", onKey);
  canvas.addEventListener("keyup", onKey);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("blur", onBlur);
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    draw();
  };
  const walk = (on: boolean) => {
    if (!setup || on === walking) return;
    walking = on;
    held.clear();
    drag = null;
    controls.enabled = !on;
    canvas.classList.toggle("walking", on);
    if (on) {
      camera.near = Math.min(home.near, setup.eye / 20);
      camera.updateProjectionMatrix();
      camera.position.set(...setup.start);
      yaw = setup.yaw;
      pitch = 0;
      settle(1);
      aim();
      canvas.focus({ preventScroll: true });
    } else {
      camera.near = home.near;
      camera.updateProjectionMatrix();
      reset();
    }
  };
  const reset = () => {
    if (walking && setup) {
      camera.position.set(...setup.start);
      yaw = setup.yaw;
      pitch = 0;
      settle(1);
      return aim();
    }
    camera.position.copy(home.position);
    controls.target.copy(home.target);
    controls.update();
    draw();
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
      // Bingkai seluruh model: jarak dari ukuran terbesar, batas dekat/jauh mengikuti skala model.
      const size = box.getSize(new THREE.Vector3());
      const span = Math.max(size.x, size.y, size.z) || 1;
      const distance = (span / (2 * Math.tan((camera.fov * Math.PI) / 360))) * 1.5;
      box.getCenter(home.target);
      home.position.copy(home.target).add(new THREE.Vector3(1, 0.65, 1).normalize().multiplyScalar(distance));
      camera.near = home.near = distance / 200;
      camera.far = distance * 50;
      controls.maxDistance = distance * 10;
      setup = walkSetup({ min: box.min.toArray(), max: box.max.toArray() });
      ground = box.min.y;
      collide = triangles(model) <= MAX_COLLIDE_TRIS;
      if (collide) solid = collider(model, solidMat);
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
    walk,
    press,
    dispose() {
      dead = true;
      if (frame) cancelAnimationFrame(frame);
      canvas.removeEventListener("keydown", onKey);
      canvas.removeEventListener("keyup", onKey);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("blur", onBlur);
      ro.disconnect();
      controls.dispose();
      if (model) free(model);
      solidMat.dispose();
      env.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}

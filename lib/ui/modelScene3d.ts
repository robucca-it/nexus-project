// Penampil model 3D (GLB) dengan Three.js. Dimuat dinamis hanya di halaman Model 3D supaya
// halaman lain tidak ikut membawa Three.js. Menggambar hanya saat kamera berubah (tanpa putaran
// animasi), jadi tidak menguras baterai saat model sekadar ditampilkan.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export type ModelHandle = { dispose(): void; reset(): void };
type Callbacks = { onProgress(loaded: number, total: number): void; onReady(): void; onError(message: string): void };

function explain(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (/draco/i.test(text)) return "Model ini memakai kompresi Draco yang belum didukung penampil. Ekspor ulang tanpa kompresi Draco.";
  if (/fetch|network|load|http|40\d|50\d/i.test(text)) return "Model tidak bisa diunduh. Periksa koneksi, lalu muat ulang halaman.";
  return "Berkas ini tidak bisa dibuka sebagai model GLB.";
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
    cb.onError("Browser ini tidak bisa menampilkan 3D (WebGL tidak tersedia).");
    return { dispose() {}, reset() {} };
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
  const home = { position: new THREE.Vector3(3, 2, 3), target: new THREE.Vector3() };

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
      if (box.isEmpty()) return cb.onError("Model ini tidak berisi geometri yang bisa ditampilkan.");
      model = gltf.scene;
      scene.add(model);
      // Bingkai seluruh model: jarak dari ukuran terbesar, batas dekat/jauh mengikuti skala model.
      const size = box.getSize(new THREE.Vector3());
      const span = Math.max(size.x, size.y, size.z) || 1;
      const distance = (span / (2 * Math.tan((camera.fov * Math.PI) / 360))) * 1.5;
      box.getCenter(home.target);
      home.position.copy(home.target).add(new THREE.Vector3(1, 0.65, 1).normalize().multiplyScalar(distance));
      camera.near = distance / 200;
      camera.far = distance * 50;
      controls.maxDistance = distance * 10;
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
    dispose() {
      dead = true;
      ro.disconnect();
      controls.dispose();
      if (model) free(model);
      env.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}

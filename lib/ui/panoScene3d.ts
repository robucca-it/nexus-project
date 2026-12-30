// Penampil panorama 360 (foto equirectangular) dengan Three.js: gambar ditempel di sisi dalam
// bola, kamera di tengahnya. Dimuat dinamis hanya di halaman tur. Menggambar hanya saat pandangan
// berubah. Seret untuk melihat sekeliling, gulir atau cubit untuk memperbesar, panah untuk papan ketik.
import * as THREE from "three";
import { m } from "../i18n.ts";
import { pointIn } from "./stageFull.ts";

export type PanoHandle = { show(src: string): void; reset(): void; dispose(): void };
type Callbacks = { onLoading(): void; onReady(info: { ratio: number }): void; onError(message: string): void };

const FOV = { min: 35, max: 95, start: 75 };
// Bujur 0 menghadap tepi kiri-kanan gambar; bagian tengahnya, arah kamera di mesin render, ada di 180.
const START_LON = 180;

export function mountPano(canvas: HTMLCanvasElement, cb: Callbacks): PanoHandle {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  } catch {
    cb.onError(m("Peramban ini tidak mendukung tur 360° (WebGL).", "This browser does not support 360° tours (WebGL)."));
    return { show() {}, reset() {}, dispose() {} };
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV.start, 1, 0.1, 100);
  const geometry = new THREE.SphereGeometry(50, 64, 32);
  geometry.scale(-1, 1, 1); // dilihat dari dalam
  const material = new THREE.MeshBasicMaterial({ color: 0x000000 });
  scene.add(new THREE.Mesh(geometry, material));

  let dead = false, lon = START_LON, lat = 0, ticket = 0;
  const draw = () => {
    if (dead) return;
    lat = Math.max(-85, Math.min(85, lat));
    const phi = THREE.MathUtils.degToRad(90 - lat), theta = THREE.MathUtils.degToRad(lon);
    camera.lookAt(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta));
    renderer.render(scene, camera);
  };
  const zoom = (fov: number) => {
    camera.fov = Math.max(FOV.min, Math.min(FOV.max, fov));
    camera.updateProjectionMatrix();
    draw();
  };
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    draw();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);

  // Satu jari atau mouse: melihat sekeliling. Dua jari: cubit untuk memperbesar.
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const down = (e: PointerEvent) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, pointIn(canvas, e));
    if (pointers.size === 2) pinch = spread();
  };
  const move = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const at = pointIn(canvas, e), dx = at.x - p.x, dy = at.y - p.y;
    pointers.set(e.pointerId, at);
    if (pointers.size === 1) {
      // Kecepatan mengikuti sudut pandang supaya gambar terasa "menempel" di jari.
      const k = camera.fov / Math.max(canvas.clientHeight, 1);
      lon -= dx * k;
      lat += dy * k;
      draw();
    } else if (pointers.size === 2 && pinch > 0) {
      const now = spread();
      zoom(camera.fov * (pinch / Math.max(now, 1)));
      pinch = now;
    }
  };
  const up = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    pinch = 0;
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    zoom(camera.fov + Math.sign(e.deltaY) * 5);
  };
  const key = (e: KeyboardEvent) => {
    const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] }[e.key];
    if (!step) return;
    e.preventDefault();
    lon += step[0];
    lat += step[1];
    draw();
  };
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("wheel", wheel, { passive: false });
  canvas.addEventListener("keydown", key);

  const loader = new THREE.TextureLoader();
  const reset = () => {
    lon = START_LON;
    lat = 0;
    zoom(FOV.start);
  };

  return {
    reset,
    show(src) {
      const mine = ++ticket; // hanya permintaan terakhir yang boleh tampil
      cb.onLoading();
      loader.load(
        src,
        (texture) => {
          if (dead || mine !== ticket) return texture.dispose();
          texture.colorSpace = THREE.SRGBColorSpace;
          material.map?.dispose();
          material.map = texture;
          material.color.set(0xffffff);
          material.needsUpdate = true;
          reset();
          resize();
          const img = texture.image as { width: number; height: number };
          cb.onReady({ ratio: img.width / Math.max(img.height, 1) });
        },
        undefined,
        () => { if (!dead && mine === ticket) cb.onError(m("Panorama gagal dimuat. Periksa koneksi, lalu coba lagi.", "The panorama could not be loaded. Check your connection and try again.")); },
      );
    },
    dispose() {
      dead = true;
      ro.disconnect();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("wheel", wheel);
      canvas.removeEventListener("keydown", key);
      material.map?.dispose();
      material.dispose();
      geometry.dispose();
      renderer.dispose();
    },
  };
}

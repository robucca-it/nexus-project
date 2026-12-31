// Penampil panorama 360 (foto equirectangular) dengan Three.js: gambar ditempel di sisi dalam
// bola, kamera di tengahnya. Dimuat dinamis hanya di halaman tur. Menggambar hanya saat pandangan
// berubah. Seret untuk melihat sekeliling, gulir atau cubit untuk memperbesar, panah untuk papan ketik.
// Titik pindah digambar PanoViewer sebagai tombol biasa di atas kanvas; berkas ini hanya memberi letaknya.
import * as THREE from "three";
import { m } from "../i18n.ts";
import { dirOf, lookOf, MAX_LAT, START, turn, type Look } from "./pano360.ts";
import { pointIn } from "./stageFull.ts";

type Point = { x: number; y: number };
export type PanoHandle = {
  /**
   * Tampilkan panorama lain, menghadap `look`. `toward` = titik yang ditekan: pandangan bergerak ke sana selama memuat.
   * Gambar lama tetap terlihat sampai yang baru siap. Hasil null = sudah digantikan permintaan lain; gagal = melempar Error.
   */
  show(src: string, look?: Look, toward?: Look): Promise<{ ratio: number } | null>;
  /** Unduh lebih dulu supaya perpindahan berikutnya terasa langsung. */
  preload(srcs: string[]): Promise<void>;
  /** Letak satu arah di dalam kanvas (px), atau null bila di belakang kamera. */
  place(look: Look): Point | null;
  /** Arah yang ditunjuk satu titik layar. */
  lookAt(e: { clientX: number; clientY: number }): Look;
  dispose(): void;
};
type Callbacks = { onDraw(): void; onTap(look: Look): void };

const FOV = { min: 35, max: 95, start: 75, walk: 52 };
const WALK_MS = 450, FADE_MS = 450, KEEP = 12;

/** `fade` = kanvas 2D di atasnya, untuk memudarkan gambar lama. Melempar Error bila WebGL tidak ada. */
export function mountPano(canvas: HTMLCanvasElement, fade: HTMLCanvasElement, cb: Callbacks): PanoHandle {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  } catch {
    throw new Error(m("Peramban ini tidak mendukung tur 360° (WebGL).", "This browser does not support 360° tours (WebGL)."));
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV.start, 1, 0.1, 100);
  const geometry = new THREE.SphereGeometry(50, 64, 32);
  geometry.scale(-1, 1, 1); // dilihat dari dalam
  const material = new THREE.MeshBasicMaterial({ color: 0x000000 });
  scene.add(new THREE.Mesh(geometry, material));

  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let dead = false, { lon, lat } = START, ticket = 0, walk = 0;
  const draw = () => {
    if (dead) return;
    lat = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
    camera.lookAt(...dirOf({ lon, lat }));
    renderer.render(scene, camera);
    cb.onDraw();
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
  const pointers = new Map<number, Point>();
  let pinch = 0, tap: Point | null = null; // tap = tekanan yang belum bergeser
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const lookAt = (e: { clientX: number; clientY: number }): Look => {
    const p = pointIn(canvas, e);
    const v = new THREE.Vector3((p.x / p.w) * 2 - 1, 1 - (p.y / p.h) * 2, 0.5).unproject(camera);
    return lookOf(v.x, v.y, v.z);
  };
  const down = (e: PointerEvent) => {
    cancelAnimationFrame(walk);
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, pointIn(canvas, e));
    tap = pointers.size === 1 ? pointers.get(e.pointerId)! : null;
    if (pointers.size === 2) pinch = spread();
  };
  const move = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const at = pointIn(canvas, e), dx = at.x - p.x, dy = at.y - p.y;
    if (tap) {
      if (Math.hypot(at.x - tap.x, at.y - tap.y) < 6) return;
      tap = null;
    }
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
    if (tap && e.type === "pointerup") cb.onTap(lookAt(e));
    tap = null;
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    zoom(camera.fov + Math.sign(e.deltaY) * 5);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Enter") return cb.onTap({ lon, lat });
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

  // Alamat berkas di storage bertanda tangan dan selalu berganti, jadi cache browser tidak pernah terpakai:
  // simpan berkasnya sendiri supaya bolak-balik antarruang tidak mengunduh ulang.
  const kept = new Map<string, Promise<string>>();
  const stop = new AbortController();
  const drop = (src: string) => {
    void kept.get(src)?.then((u) => URL.revokeObjectURL(u), () => {});
    kept.delete(src);
  };
  const fetched = (src: string): Promise<string> => {
    const have = kept.get(src);
    if (have) {
      kept.delete(src);
      kept.set(src, have); // paling baru dipakai = terakhir dibuang
      return have;
    }
    const url = fetch(src, { signal: stop.signal }).then(async (r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return URL.createObjectURL(await r.blob());
    });
    kept.set(src, url);
    url.catch(() => { if (kept.get(src) === url) kept.delete(src); });
    if (kept.size > KEEP) drop(kept.keys().next().value!);
    return url;
  };

  /** Berputar dan mendekat ke titik yang ditekan. */
  const walkTo = (to: Look) => {
    const from = { lon, lat, fov: camera.fov }, t0 = performance.now(), by = turn(lon, to.lon);
    const step = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - t0) / WALK_MS)), e = 1 - (1 - k) ** 3;
      lon = from.lon + by * e;
      lat = from.lat + (to.lat / 2 - from.lat) * e;
      zoom(from.fov + (Math.min(FOV.walk, from.fov) - from.fov) * e);
      if (k < 1) walk = requestAnimationFrame(step);
    };
    walk = requestAnimationFrame(step);
    return new Promise((r) => setTimeout(r, WALK_MS));
  };
  /** Salin gambar terakhir ke atas kanvas lalu pudarkan. Satu tekstur saja di memori GPU: panorama 8K memakan sekitar 180 MB. */
  const fadeOut = () => {
    draw(); // isi kanvas WebGL hanya bisa disalin tepat setelah digambar
    fade.width = canvas.width;
    fade.height = canvas.height;
    fade.getContext("2d")?.drawImage(canvas, 0, 0);
    fade.getAnimations().forEach((a) => a.cancel());
    fade.animate(calm ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(1.12)" }], { duration: FADE_MS, easing: "ease-out" })
      .onfinish = () => { fade.width = 0; };
  };

  return {
    lookAt,
    place(look) {
      camera.updateMatrixWorld();
      const v = new THREE.Vector3(...dirOf(look));
      if (v.dot(camera.getWorldDirection(new THREE.Vector3())) <= 0.05) return null;
      v.project(camera);
      return { x: ((v.x + 1) / 2) * canvas.clientWidth, y: ((1 - v.y) / 2) * canvas.clientHeight };
    },
    async preload(srcs) {
      const mine = ticket;
      for (const src of srcs) {
        if (dead || mine !== ticket) return;
        await fetched(src).catch(() => {});
      }
    },
    async show(src, look = START, toward) {
      const mine = ++ticket; // hanya permintaan terakhir yang boleh tampil
      cancelAnimationFrame(walk);
      const walked = toward && !calm ? walkTo(toward) : null;
      let texture: THREE.Texture;
      try {
        texture = await new THREE.TextureLoader().loadAsync(await fetched(src));
      } catch {
        if (dead || mine !== ticket) return null;
        cancelAnimationFrame(walk);
        zoom(FOV.start);
        throw new Error(m("Panorama gagal dimuat. Periksa koneksi, lalu coba lagi.", "The panorama could not be loaded. Check your connection and try again."));
      }
      await walked;
      if (dead || mine !== ticket) {
        texture.dispose();
        return null;
      }
      cancelAnimationFrame(walk);
      if (material.map) fadeOut();
      texture.colorSpace = THREE.SRGBColorSpace;
      material.map?.dispose();
      material.map = texture;
      material.color.set(0xffffff);
      material.needsUpdate = true;
      ({ lon, lat } = look);
      camera.fov = FOV.start;
      resize();
      const img = texture.image as { width: number; height: number };
      return { ratio: img.width / Math.max(img.height, 1) };
    },
    dispose() {
      dead = true;
      stop.abort();
      for (const src of [...kept.keys()]) drop(src);
      cancelAnimationFrame(walk);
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

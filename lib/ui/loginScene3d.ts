// Scene 3D halaman login (Three.js): maket arsitektur di atas alas bundar, gedung kaca yang sedang
// dibangun lantai demi lantai, bangunan rendah di sampingnya, crane menara, dan pohon.
// Dimuat dinamis hanya di /login supaya halaman lain tidak ikut membawa Three.js.
// Interaksi: condong mengikuti kursor, seret untuk memutar alas (dengan inersia),
// klik gedung untuk membangun ulang, klik pohon untuk memantul, crane berayun saat form dikirim.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

type Opts = { reducedMotion: boolean; isDark: () => boolean };

const TAU = Math.PI * 2;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const easeOutBack = (t: number) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

const FLOOR_H = 0.46;
const TOWER_FLOORS = 6; // lantai teratas masih berupa rangka (sedang dibangun)
const DONE = 99; // waktu "semua sudah terpasang" untuk gambar diam

export function mountLoginScene(canvas: HTMLCanvasElement, opts: Opts): () => void {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = env;

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
  const target = new THREE.Vector3(0, 1.25, 0);

  const key = new THREE.DirectionalLight(0xffffff, 1.3);
  key.position.set(4, 7, 5);
  scene.add(key);

  // Material: maket putih (seperti model arsitek), kaca biru, struktur abu, crane oranye.
  const massMat = new THREE.MeshPhysicalMaterial({ roughness: 0.45, clearcoat: 0.3, clearcoatRoughness: 0.3 });
  const plinthMat = new THREE.MeshPhysicalMaterial({ roughness: 0.6, clearcoat: 0.2 });
  const glassMat = new THREE.MeshPhysicalMaterial({ color: "#4f9be0", roughness: 0.06, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.2 });
  const steelMat = new THREE.MeshStandardMaterial({ color: "#8e8e93", roughness: 0.4, metalness: 0.3 });
  const craneMat = new THREE.MeshPhysicalMaterial({ color: "#ff9500", roughness: 0.3, clearcoat: 0.8 });
  const leafMat = new THREE.MeshPhysicalMaterial({ color: "#34c759", roughness: 0.35, clearcoat: 0.6, iridescence: 0.2 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: "#a2845e", roughness: 0.8 });

  const root = new THREE.Group(); // condong ikut kursor
  scene.add(root);
  const table = new THREE.Group(); // alas yang diputar dengan seret
  root.add(table);

  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(3.3, 3.3, 0.2, 96), plinthMat);
  plinth.position.y = -0.1;
  table.add(plinth);

  // Gedung utama: lantai kaca bertumpuk yang sedikit memuntir.
  const slabGeo = new RoundedBoxGeometry(1.9, 0.07, 1.4, 2, 0.03);
  const glassGeo = new RoundedBoxGeometry(1.76, FLOOR_H - 0.07, 1.26, 2, 0.04);
  const colGeo = new THREE.BoxGeometry(0.06, FLOOR_H - 0.07, 0.06);
  const tower = new THREE.Group();
  tower.position.set(0.15, 0, -0.1);
  table.add(tower);
  type Floor = { g: THREE.Group; y: number; delay: number };
  const floors: Floor[] = [];
  const addFloor = (parent: THREE.Group, i: number, twist: number, frame: boolean, delay: number, sx = 1, sz = 1) => {
    const g = new THREE.Group();
    const slab = new THREE.Mesh(slabGeo, massMat);
    slab.position.y = 0.035;
    g.add(slab);
    if (frame) {
      for (const [x, z] of [[-0.82, -0.57], [0.82, -0.57], [-0.82, 0.57], [0.82, 0.57], [0, -0.57], [0, 0.57]]) {
        const c = new THREE.Mesh(colGeo, steelMat);
        c.position.set(x, 0.07 + (FLOOR_H - 0.07) / 2, z);
        g.add(c);
      }
    } else {
      const glass = new THREE.Mesh(glassGeo, glassMat);
      glass.position.y = 0.07 + (FLOOR_H - 0.07) / 2;
      g.add(glass);
    }
    g.scale.set(sx, 1, sz);
    g.rotation.y = twist;
    const y = i * FLOOR_H;
    g.position.y = y;
    parent.add(g);
    floors.push({ g, y, delay });
  };
  for (let i = 0; i < TOWER_FLOORS; i++) addFloor(tower, i, i * 0.06, i === TOWER_FLOORS - 1, 0.35 + i * 0.22);

  // Bangunan rendah di samping (dua lantai, lebih lebar).
  const annex = new THREE.Group();
  annex.position.set(-1.75, 0, 0.75);
  annex.rotation.y = -0.35;
  table.add(annex);
  for (let i = 0; i < 2; i++) addFloor(annex, i, 0, false, 0.2 + i * 0.22, 0.72, 0.75);
  const annexRoof = new THREE.Mesh(slabGeo, massMat);
  annexRoof.scale.set(0.72, 1, 0.75);
  annexRoof.position.y = 2 * FLOOR_H + 0.035;
  annex.add(annexRoof);
  const buildings = [tower, annex];

  // Crane menara: tiang, lengan berputar, troli, kabel, dan panel kaca yang sedang diangkat.
  const crane = new THREE.Group();
  crane.position.set(1.75, 0, -1.15);
  table.add(crane);
  const MAST = 3.85;
  const mast = new THREE.Mesh(new THREE.BoxGeometry(0.1, MAST, 0.1), craneMat);
  mast.position.y = MAST / 2;
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.08, 0.34), steelMat);
  base.position.y = 0.04;
  crane.add(mast, base);
  const slew = new THREE.Group();
  slew.position.y = MAST;
  crane.add(slew);
  const jib = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.07, 0.07), craneMat);
  jib.position.x = -0.95;
  const counter = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.06, 0.06), craneMat);
  counter.position.x = 0.5;
  const weight = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.2, 0.2, 2, 0.03), steelMat);
  weight.position.set(0.82, -0.08, 0);
  const cab = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.18, 0.18, 2, 0.04), massMat);
  cab.position.set(0.05, -0.13, 0.12);
  const apex = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.42, 4), craneMat);
  apex.position.y = 0.24;
  slew.add(jib, counter, weight, cab, apex);
  const trolley = new THREE.Group();
  trolley.position.x = -1.55;
  slew.add(trolley);
  const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 1, 6), steelMat);
  const load = new THREE.Group();
  const hook = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.08), steelMat);
  const panel = new THREE.Mesh(new RoundedBoxGeometry(0.6, 0.36, 0.05, 2, 0.02), glassMat);
  panel.position.y = -0.23;
  load.add(hook, panel);
  trolley.add(cable, load);

  // Pohon
  const trees = (
    [[2.5, 1.2, 1], [-2.6, -0.9, 0.85], [1.0, 2.15, 0.75], [-0.6, -2.3, 0.9], [2.65, -0.2, 0.65]] as const
  ).map(([x, z, s], i) => {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.32, 8), trunkMat);
    trunk.position.y = 0.16;
    const crown = new THREE.Mesh(new THREE.SphereGeometry(0.27, 24, 16), leafMat);
    crown.position.y = 0.48;
    crown.scale.y = 1.12;
    g.add(trunk, crown);
    g.position.set(x, 0, z);
    g.userData = { s, delay: 1.6 + i * 0.1, pop: 0 };
    table.add(g);
    return g;
  });

  const applyTheme = () => {
    const dark = opts.isDark();
    massMat.color.set(dark ? "#e5e5ea" : "#ffffff");
    plinthMat.color.set(dark ? "#3a3a3c" : "#f2f2f4");
    glassMat.color.set(dark ? "#5aa9f0" : "#4f9be0");
    renderer.toneMappingExposure = dark ? 0.9 : 1.0;
  };
  applyTheme();

  // Kamera: dari atas serong; mundur di layar sempit supaya alas tidak terpotong.
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const dist = Math.max(12.5, 15 / camera.aspect);
    camera.position.set(0, dist * 0.36, dist);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
  };
  resize();

  // Input
  const pointer = new THREE.Vector2();
  const ndc = new THREE.Vector2(9, 9);
  const tilt = new THREE.Vector2();
  let dragging = false, moved = 0, lastX = 0, vel = 0, spin = -0.35, impulse = 0, swing = 0;
  let buildStart = 0; // waktu mulai animasi pembangunan (detik)
  const ray = new THREE.Raycaster();
  const t0 = performance.now();
  const now = () => (performance.now() - t0) / 1000;

  const setNdc = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  };
  const onMove = (e: PointerEvent) => {
    pointer.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
    setNdc(e);
    if (dragging) {
      vel = (e.clientX - lastX) * 0.006;
      moved += Math.abs(e.clientX - lastX);
      lastX = e.clientX;
    }
  };
  type Hit = { kind: "building" } | { kind: "tree"; tree: THREE.Object3D } | null;
  const hit = (): Hit => {
    ray.setFromCamera(ndc, camera);
    const o = ray.intersectObjects([...buildings, ...trees], true)[0]?.object;
    for (let p: THREE.Object3D | null | undefined = o; p; p = p.parent) {
      if (buildings.includes(p as THREE.Group)) return { kind: "building" };
      if (trees.includes(p as THREE.Group)) return { kind: "tree", tree: p };
    }
    return null;
  };
  const onDown = (e: PointerEvent) => {
    setNdc(e); // sentuhan tidak selalu didahului pointermove
    dragging = true;
    moved = 0;
    lastX = e.clientX;
    canvas.setPointerCapture(e.pointerId);
    canvas.dataset.drag = "1";
  };
  const onUp = (e: PointerEvent) => {
    if (dragging && moved < 6) {
      // Ketukan (bukan seretan): bangun ulang gedung atau pantulkan pohon.
      const h = hit();
      if (h?.kind === "building") buildStart = now();
      if (h?.kind === "tree") h.tree.userData.pop = 1;
    }
    dragging = false;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    delete canvas.dataset.drag;
  };
  const onLeave = () => ndc.set(9, 9);
  const onSubmit = () => { impulse = TAU / 3; swing = 1; };

  // Posisi semua bagian pada waktu t (detik) dan waktu bangun bt.
  const pose = (t: number, bt: number, dt: number) => {
    plinth.scale.setScalar(Math.max(0.001, easeOutBack(clamp01(t / 0.9))));
    for (const f of floors) {
      const k = easeOutCubic(clamp01((bt - f.delay) / 0.55));
      f.g.position.y = f.y + (1 - k) * 2.2;
      f.g.visible = k > 0;
    }
    const c = easeOutBack(clamp01((t - 1.2) / 0.8));
    crane.scale.set(1, Math.max(0.001, c), 1);
    // Lengan crane berayun pelan; dorongan saat form dikirim
    swing = Math.max(0, swing - dt * 0.6);
    slew.rotation.y = 0.35 + Math.sin(t * 0.35) * 0.35 + Math.sin(swing * Math.PI) * 0.9;
    trolley.position.x = -1.45 + Math.sin(t * 0.5) * 0.25;
    const L = 0.75 + Math.sin(t * 0.6) * 0.2; // panjang kabel: panel melayang di atas lantai yang sedang dibangun
    cable.scale.y = L;
    cable.position.y = -L / 2;
    load.position.y = -L - 0.03;
    load.rotation.y = Math.sin(t * 0.8) * 0.4;
    for (const tr of trees) {
      const u = tr.userData;
      u.pop = Math.max(0, u.pop - dt * 1.6);
      const pop = Math.sin((1 - u.pop) * Math.PI) * u.pop * 0.5;
      tr.scale.setScalar(Math.max(0.001, easeOutBack(clamp01((t - u.delay) / 0.6))) * u.s * (1 + pop));
    }
  };

  const clock = new THREE.Clock();
  let raf = 0;
  const frame = () => {
    const dt = Math.min(clock.getDelta(), 1 / 20);
    const t = now();

    tilt.x += (pointer.y * 0.12 - tilt.x) * Math.min(1, dt * 3);
    tilt.y += (pointer.x * 0.3 - tilt.y) * Math.min(1, dt * 3);
    if (!dragging) vel *= Math.pow(0.05, dt);
    const imp = impulse * Math.min(1, dt * 3);
    impulse -= imp;
    spin += vel + imp + (dragging ? 0 : dt * 0.06); // putaran pelan seperti meja putar maket

    root.rotation.x = tilt.x;
    root.rotation.y = tilt.y;
    table.rotation.y = spin;
    pose(t, t - buildStart, dt);

    canvas.dataset.hover = !dragging && hit() ? "1" : "";
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  };

  // Gerak dikurangi: satu gambar diam yang sudah terbangun, digambar ulang saat ukuran atau tema berubah.
  const still = () => {
    table.rotation.y = spin;
    pose(DONE, DONE, 0);
    renderer.render(scene, camera);
  };

  const play = () => {
    if (raf || opts.reducedMotion || document.hidden) return;
    clock.getDelta();
    raf = requestAnimationFrame(frame);
  };
  const pause = () => { cancelAnimationFrame(raf); raf = 0; };
  const onVis = () => (document.hidden ? pause() : play());
  const ro = new ResizeObserver(() => { resize(); if (opts.reducedMotion) still(); });
  ro.observe(canvas);
  const onTheme = () => { applyTheme(); if (opts.reducedMotion) still(); };
  const mo = new MutationObserver(onTheme);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  mq.addEventListener("change", onTheme);

  if (opts.reducedMotion) {
    still();
  } else {
    window.addEventListener("pointermove", onMove, { passive: true });
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("pointerleave", onLeave);
    document.addEventListener("submit", onSubmit);
    document.addEventListener("visibilitychange", onVis);
    play();
  }

  return () => {
    pause();
    ro.disconnect();
    mo.disconnect();
    mq.removeEventListener("change", onTheme);
    window.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointerup", onUp);
    canvas.removeEventListener("pointercancel", onUp);
    canvas.removeEventListener("pointerleave", onLeave);
    document.removeEventListener("submit", onSubmit);
    document.removeEventListener("visibilitychange", onVis);
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        geos.add(o.geometry);
        mats.add(o.material as THREE.Material);
      }
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
    env.dispose();
    pmrem.dispose();
    renderer.dispose();
  };
}

// Scene 3D halaman login (Three.js). Dimuat dinamis hanya di /login supaya halaman lain tidak ikut membawa Three.js.
// Isi: ubin logo "N" mengilap di tengah, dikelilingi bentuk-bentuk lembut berwarna menu aplikasi.
// Interaksi: condong mengikuti kursor, seret untuk memutar (dengan inersia), sentuh bentuk untuk memantulkannya.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

type Opts = { reducedMotion: boolean; isDark: () => boolean };

const TAU = Math.PI * 2;
const easeOutBack = (t: number) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);

// Huruf N sebagai satu poligon (tanpa memuat font).
function letterN() {
  const s = new THREE.Shape();
  const w = 0.92, h = 1.08, b = 0.24; // lebar, tinggi, tebal batang
  s.moveTo(-w / 2, -h / 2);
  s.lineTo(-w / 2 + b, -h / 2);
  s.lineTo(-w / 2 + b, h / 2 - b * 1.55);
  s.lineTo(w / 2 - b, -h / 2);
  s.lineTo(w / 2, -h / 2);
  s.lineTo(w / 2, h / 2);
  s.lineTo(w / 2 - b, h / 2);
  s.lineTo(w / 2 - b, -h / 2 + b * 1.55);
  s.lineTo(-w / 2 + b, h / 2);
  s.lineTo(-w / 2, h / 2);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.025, bevelSegments: 4, curveSegments: 1 });
  g.center();
  return g;
}

export function mountLoginScene(canvas: HTMLCanvasElement, opts: Opts): () => void {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = env;

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  camera.position.set(0, 0, 11);

  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(3, 5, 6);
  scene.add(key);

  const root = new THREE.Group();
  scene.add(root);

  // Ubin logo: warna mengikuti tema seperti .logo di CSS (gelap di mode terang, terang di mode gelap).
  const tileMat = new THREE.MeshPhysicalMaterial({ roughness: 0.35, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 0.55 });
  const letterMat = new THREE.MeshPhysicalMaterial({ roughness: 0.4, metalness: 0, clearcoat: 0.4, envMapIntensity: 0.45 });
  const hero = new THREE.Group();
  const tile = new THREE.Mesh(new RoundedBoxGeometry(2.3, 2.3, 0.5, 6, 0.42), tileMat);
  const nFront = new THREE.Mesh(letterN(), letterMat);
  nFront.position.z = 0.3;
  const nBack = nFront.clone();
  nBack.position.z = -0.3;
  nBack.rotation.y = Math.PI;
  hero.add(tile, nFront, nBack);
  root.add(hero);

  // Bentuk satelit, warna diambil dari ikon menu aplikasi.
  const glossy = (hex: string) =>
    new THREE.MeshPhysicalMaterial({ color: hex, roughness: 0.18, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06, iridescence: 0.35, iridescenceIOR: 1.4 });
  const defs: { geo: THREE.BufferGeometry; color: string; pos: [number, number, number] }[] = [
    { geo: new THREE.SphereGeometry(0.52, 48, 32), color: "#0071e3", pos: [-2.55, 1.35, 0.4] },
    { geo: new THREE.TorusGeometry(0.42, 0.17, 24, 64), color: "#ff9500", pos: [2.45, 1.55, -0.3] },
    { geo: new RoundedBoxGeometry(0.78, 0.78, 0.78, 4, 0.18), color: "#28a745", pos: [2.7, -1.25, 0.5] },
    { geo: new THREE.CapsuleGeometry(0.22, 0.62, 8, 24), color: "#5856d6", pos: [-2.4, -1.45, -0.2] },
    { geo: new THREE.SphereGeometry(0.26, 32, 20), color: "#af52de", pos: [0.6, 2.15, -1.2] },
    { geo: new RoundedBoxGeometry(0.42, 0.95, 0.42, 3, 0.1), color: "#8e8e93", pos: [-0.6, -1.95, 0.9] },
  ];
  const sats = defs.map((d, i) => {
    const m = new THREE.Mesh(d.geo, glossy(d.color));
    m.position.set(...d.pos);
    m.rotation.set(i * 0.7, i * 1.3, i * 0.4);
    m.userData = { base: new THREE.Vector3(...d.pos), phase: i * 1.7, spin: 0.15 + (i % 3) * 0.08, pop: 0, hover: 0 };
    root.add(m);
    return m;
  });

  const applyTheme = () => {
    const dark = opts.isDark();
    tileMat.color.set(dark ? "#f5f5f7" : "#1d1d1f");
    letterMat.color.set(dark ? "#000000" : "#ffffff");
    // Pantulan lingkungan + clearcoat membuat huruf gelap tampak abu-abu: redam di mode gelap.
    letterMat.envMapIntensity = dark ? 0.08 : 0.45;
    letterMat.clearcoat = dark ? 0 : 0.4;
    letterMat.roughness = dark ? 0.7 : 0.4;
    renderer.toneMappingExposure = dark ? 0.95 : 1.05;
  };
  applyTheme();

  // Ukuran: di layar lebar scene sedikit diperkecil supaya bentuk tidak terpotong tepi.
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Jaga semua bentuk (lebar ~7 unit) tetap di dalam bingkai pada rasio apa pun.
    camera.position.z = Math.max(11, 12.6 / camera.aspect);
    camera.updateProjectionMatrix();
  };
  resize();

  // Input
  const pointer = new THREE.Vector2(); // -1..1 terhadap jendela, untuk condong
  const ndc = new THREE.Vector2(9, 9); // terhadap kanvas, untuk raycast
  const tilt = new THREE.Vector2();
  let dragging = false, lastX = 0, lastY = 0, velY = 0, velX = 0, spinY = 0, spinX = 0, impulse = 0;
  const ray = new THREE.Raycaster();

  const onMove = (e: PointerEvent) => {
    pointer.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    if (dragging) {
      velY = (e.clientX - lastX) * 0.006;
      velX = (e.clientY - lastY) * 0.004;
      lastX = e.clientX;
      lastY = e.clientY;
    }
  };
  const hit = () => {
    ray.setFromCamera(ndc, camera);
    return ray.intersectObjects(sats, false)[0]?.object;
  };
  const onDown = (e: PointerEvent) => {
    const o = hit();
    if (o) o.userData.pop = 1;
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    canvas.dataset.drag = "1";
  };
  const onUp = (e: PointerEvent) => {
    dragging = false;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    delete canvas.dataset.drag;
  };
  const onLeave = () => ndc.set(9, 9);
  // Saat form dikirim, logo berputar sekali sebagai umpan balik.
  const onSubmit = () => { impulse = TAU; };

  const clock = new THREE.Clock();
  let raf = 0;
  const start = performance.now();

  const frame = () => {
    const dt = Math.min(clock.getDelta(), 1 / 20);
    const t = (performance.now() - start) / 1000;

    // Condong mengikuti kursor (pegas lembut)
    tilt.x += (pointer.y * 0.22 - tilt.x) * Math.min(1, dt * 3);
    tilt.y += (pointer.x * 0.35 - tilt.y) * Math.min(1, dt * 3);

    // Seret: putar dengan inersia
    if (!dragging) { velY *= Math.pow(0.04, dt); velX *= Math.pow(0.04, dt); }
    spinY += velY;
    spinX = THREE.MathUtils.clamp(spinX + velX, -0.6, 0.6) * (dragging ? 1 : Math.pow(0.2, dt));
    const imp = impulse * Math.min(1, dt * 4);
    impulse -= imp;
    spinY += imp;

    root.rotation.x = tilt.x + spinX * 0.4;
    root.rotation.y = tilt.y + Math.sin(t * 0.25) * 0.08;
    hero.rotation.y = spinY + Math.sin(t * 0.5) * 0.12;
    hero.rotation.x = spinX + Math.sin(t * 0.4) * 0.05;
    hero.position.y = Math.sin(t * 0.8) * 0.06;

    // Masuk: skala dari kecil dengan sedikit lentingan
    const intro = (d: number) => easeOutBack(THREE.MathUtils.clamp((t - d) / 1.1, 0, 1));
    hero.scale.setScalar(Math.max(0.001, intro(0)));

    const hovered = dragging ? undefined : hit();
    canvas.dataset.hover = hovered ? "1" : "";
    sats.forEach((m, i) => {
      const u = m.userData;
      u.hover += ((m === hovered ? 1 : 0) - u.hover) * Math.min(1, dt * 8);
      u.pop = Math.max(0, u.pop - dt * 1.6);
      const popS = Math.sin((1 - u.pop) * Math.PI) * u.pop * 0.6;
      m.scale.setScalar(Math.max(0.001, intro(0.15 + i * 0.08)) * (1 + u.hover * 0.12 + popS));
      m.position.set(u.base.x + Math.sin(t * 0.5 + u.phase) * 0.12, u.base.y + Math.sin(t * 0.7 + u.phase) * 0.18, u.base.z);
      m.rotation.x += dt * u.spin + u.pop * dt * 6;
      m.rotation.y += dt * u.spin * 0.8;
    });

    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  };

  // Gerak dikurangi: satu gambar diam, digambar ulang hanya saat ukuran atau tema berubah.
  const still = () => {
    hero.rotation.set(-0.12, 0.35, 0);
    root.rotation.set(0.06, -0.12, 0);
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
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    env.dispose();
    pmrem.dispose();
    renderer.dispose();
  };
}

// Avatar Tur 3D. Karakter utama adalah model bertulang di public/tur3d/anak.glb (anak laki-laki
// kartun, tangan di saku). Selama model dimuat, atau kalau gagal dimuat, yang tampil adalah versi
// sederhana dari bentuk dasar Three.js di bawah ini.
// Pose dihitung di tour3d.ts (bisa diuji); di sini hanya dipasang ke sendi dan dihaluskan.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { BODY, type Pose } from "./tour3d.ts";

const MODEL_URL = "/tur3d/anak.glb";
/** Jarak sendi pinggul ke alas duduk pada model (meter, sebelum skala). */
const MODEL_SEAT_PAD = 0.07;
type Rig = { hips: THREE.Object3D; spine: THREE.Object3D; thighL: THREE.Object3D; shinL: THREE.Object3D; thighR: THREE.Object3D; shinR: THREE.Object3D; rest: number };

export type Avatar = {
  root: THREE.Group;
  /** Bayangan bulat di lantai: menapakkan avatar saat bayangan matahari mati atau terhalang atap. */
  blob: THREE.Mesh;
  /** Geser pose saat ini menuju `target`; `k` = 0..1 (1 = langsung). */
  pose(target: Pose, k: number): void;
  dispose(): void;
};

const SKIN = 0xffd2b0, SHIRT = 0xa6d4ee, COLLAR = 0x8fc0de, JEANS = 0x23407a, CUFF = 0x6d8fb8, SHOE = 0xf4f4f2, SOLE = 0xd6d6d2;
const HAIR = 0x4a3426, EYE = 0xffffff, IRIS = 0x5a3520, PUPIL = 0x1b1310, MOUTH = 0xb5655a;

export function createAvatar(scale: number): Avatar {
  const owned: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];
  const mat = (color: number, roughness = 0.82) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
    owned.push(m);
    return m;
  };
  const skin = mat(SKIN, 0.6), shirt = mat(SHIRT, 0.9), collar = mat(COLLAR, 0.9), jeans = mat(JEANS, 0.9), cuff = mat(CUFF, 0.9);
  const shoe = mat(SHOE, 0.55), sole = mat(SOLE, 0.7), hair = mat(HAIR, 0.85), white = mat(EYE, 0.35), iris = mat(IRIS, 0.4), pupil = mat(PUPIL, 0.3), mouth = mat(MOUTH, 0.7);
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
    owned.push(g);
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = true;
    return o;
  };
  // Bola yang dipipihkan atau dipanjangkan: bahan dasar wajah dan jumbai rambut.
  const blobby = (r: number, m: THREE.Material, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, seg = 12) => {
    const o = mesh(new THREE.SphereGeometry(r, seg, Math.max(6, seg - 4)), m, x, y, z);
    o.scale.set(sx, sy, sz);
    return o;
  };
  // Ruas menggantung ke bawah dari sendinya: kapsul sepanjang `len` dengan pusat di tengah ruas.
  const limb = (radius: number, len: number, m: THREE.Material) => mesh(new THREE.CapsuleGeometry(radius, Math.max(len - radius * 2, 0.01), 4, 10), m, 0, -len / 2, 0);
  const joint = (parent: THREE.Object3D, x: number, y: number, z = 0) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  };

  const root = new THREE.Group();
  root.scale.setScalar(scale);
  // Versi sederhana: tampil sampai model selesai dimuat.
  const simple = new THREE.Group();
  root.add(simple);
  const body = joint(simple, 0, BODY.hips);
  body.add(mesh(new THREE.CapsuleGeometry(0.086, 0.08, 4, 12), jeans, 0, 0.0, 0).rotateZ(Math.PI / 2));

  // Badan: kaus longgar berleher bulat yang menutup pinggang celana (profil diputar, lalu dipipihkan).
  const spine = joint(body, 0, 0.04);
  const profile = [[0.001, -0.035], [0.14, -0.035], [0.147, 0.0], [0.143, 0.14], [0.146, 0.28], [0.158, 0.39], [0.152, 0.45], [0.105, 0.492], [0.06, 0.506]].map(([r, y]) => new THREE.Vector2(r, y));
  const torso = mesh(new THREE.LatheGeometry(profile, 24), shirt);
  torso.scale.set(1.03, 1, 0.76);
  spine.add(torso);
  const neckline = mesh(new THREE.TorusGeometry(0.058, 0.011, 8, 20), collar, 0, 0.502, -0.002);
  neckline.rotation.x = Math.PI / 2;
  neckline.scale.set(1.05, 0.85, 1);
  spine.add(neckline);
  spine.add(mesh(new THREE.CylinderGeometry(0.04, 0.046, 0.1, 12), skin, 0, 0.53, 0));

  // Kepala: sedikit lebih besar dari ukuran nyata, seperti tokoh kartun. Depan = -Z.
  const head = joint(spine, 0, 0.685);
  head.scale.setScalar(1.17);
  head.add(blobby(0.122, skin, 0, 0, 0, 1, 1.06, 1, 24));
  for (const side of [-1, 1]) {
    head.add(blobby(0.03, skin, side * 0.12, -0.012, 0.008, 0.45, 1, 0.8));
    head.add(blobby(0.032, white, side * 0.047, 0.004, -0.098, 1, 1.15, 0.5, 14));
    head.add(blobby(0.0255, iris, side * 0.046, 0.002, -0.1085, 1, 1.1, 0.45, 14));
    head.add(blobby(0.014, pupil, side * 0.0455, 0.002, -0.1175, 1, 1.1, 0.4, 10));
    head.add(blobby(0.0055, white, side * 0.0455 + 0.008, 0.012, -0.122, 1, 1, 0.5, 8));
    const brow = mesh(new THREE.CapsuleGeometry(0.0055, 0.034, 3, 6), hair, side * 0.048, 0.062, -0.106);
    brow.rotation.z = Math.PI / 2 - side * 0.14;
    head.add(brow);
  }
  head.add(blobby(0.013, skin, 0, -0.024, -0.123, 1, 0.9, 0.8, 10));
  const smile = mesh(new THREE.TorusGeometry(0.024, 0.0042, 6, 14, Math.PI * 0.62), mouth, 0, -0.042, -0.111);
  smile.rotation.z = Math.PI + (Math.PI * 0.38) / 2;
  head.add(smile);
  // Rambut pendek acak: tempurung di atas dan belakang kepala, poni runcing menyamping, helai mencuat di ubun-ubun.
  head.add(mesh(new THREE.SphereGeometry(0.132, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.45), hair, 0, 0.012, 0.01));
  head.add(mesh(new THREE.SphereGeometry(0.132, 18, 12, 0, Math.PI, 0, Math.PI * 0.72), hair, 0, 0.008, 0.008));
  // Helai = kerucut pipih; pangkal di (x, y, z), ujung mengarah ke (dx, dy, dz).
  const strand = (x: number, y: number, z: number, dx: number, dy: number, dz: number, len: number, r = 0.03) => {
    const g = new THREE.ConeGeometry(r, len, 7);
    g.translate(0, len / 2, 0);
    const o = mesh(g, hair, x, y, z);
    o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx, dy, dz).normalize());
    o.scale.set(1, 1, 0.6);
    head.add(o);
  };
  // Poni: dari garis rambut turun ke dahi, condong ke satu sisi.
  for (const [x, len, lean] of [[-0.085, 0.05, -0.25], [-0.05, 0.058, -0.3], [-0.012, 0.062, -0.32], [0.028, 0.056, -0.38], [0.064, 0.048, -0.3], [0.094, 0.042, 0.15]] as const) {
    strand(x, 0.122, -0.06 - (1 - Math.abs(x) / 0.1) * 0.03, lean, -1, -0.62, len, 0.032);
  }
  // Pelipis dan ubun-ubun.
  strand(-0.118, 0.07, -0.02, -0.1, -1, -0.25, 0.075, 0.028);
  strand(0.118, 0.07, -0.02, 0.1, -1, -0.25, 0.075, 0.028);
  for (const [x, z, dx, dz, len] of [[-0.05, -0.04, -0.5, -0.5, 0.06], [0.01, -0.06, 0.2, -0.7, 0.065], [0.06, -0.02, 0.6, -0.3, 0.06], [-0.02, 0.02, -0.3, 0.3, 0.07], [0.04, 0.05, 0.4, 0.5, 0.06], [-0.07, 0.04, -0.7, 0.3, 0.055], [0, 0.085, 0, 0.9, 0.05], [-0.085, -0.01, -0.8, -0.2, 0.05], [0.09, 0.0, 0.8, -0.1, 0.05], [0.02, -0.01, 0.1, -0.2, 0.075], [-0.03, -0.075, -0.3, -0.9, 0.05]] as const) {
    strand(x, 0.118 - Math.hypot(x, z) * 0.25, z, dx, 1, dz, len, 0.034);
  }

  const arm = (side: number) => {
    const shoulder = joint(spine, side * 0.158, 0.445);
    shoulder.add(limb(0.04, 0.29, skin));
    shoulder.add(blobby(0.0525, shirt, 0, 0, 0, 1, 1, 1, 18));
    shoulder.add(mesh(new THREE.CylinderGeometry(0.052, 0.057, 0.135, 18), shirt, 0, -0.0675, 0)); // lengan kaus pendek
    const elbow = joint(shoulder, 0, -0.28);
    elbow.add(limb(0.036, 0.25, skin));
    elbow.add(blobby(0.043, skin, 0, -0.27, 0, 0.9, 1.1, 0.75, 10));
    return { shoulder, elbow, side };
  };
  const leg = (side: number) => {
    const hip = joint(body, side * 0.085, -0.02);
    hip.add(limb(0.07, BODY.thigh + 0.04, jeans));
    const knee = joint(hip, 0, -BODY.thigh);
    knee.add(limb(0.056, BODY.shin - 0.05, jeans));
    knee.add(mesh(new THREE.CylinderGeometry(0.064, 0.064, 0.075, 14), cuff, 0, -BODY.shin + 0.115, 0)); // gulungan jins
    knee.add(mesh(new THREE.CylinderGeometry(0.034, 0.036, 0.07, 10), skin, 0, -BODY.shin + 0.06, 0));
    const upper = mesh(new THREE.CapsuleGeometry(0.05, 0.13, 4, 10), shoe, 0, -BODY.shin + 0.034, -0.055);
    upper.rotation.x = Math.PI / 2;
    upper.scale.set(1, 1, 0.85);
    const under = mesh(new THREE.CapsuleGeometry(0.053, 0.135, 4, 10), sole, 0, -BODY.shin + 0.003, -0.055);
    under.rotation.x = Math.PI / 2;
    under.scale.set(1, 1, 0.3);
    knee.add(upper, under);
    return { hip, knee };
  };
  const armL = arm(-1), armR = arm(1), legL = leg(-1), legR = leg(1);

  // Bayangan bulat: gradasi radial dari kanvas kecil.
  const cv = document.createElement("canvas");
  cv.width = cv.height = 64;
  const ctx = cv.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    g.addColorStop(0, "rgba(0,0,0,.42)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(cv);
  owned.push(tex);
  const blobMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  owned.push(blobMat);
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(0.9 * scale, 0.9 * scale), blobMat);
  owned.push(blob.geometry);
  blob.rotation.x = -Math.PI / 2;
  blob.renderOrder = 1;

  let cur: Pose | null = null;
  let rig: Rig | null = null;
  let model: THREE.Object3D | null = null;
  let gone = false;
  const free = (o: THREE.Object3D) => o.traverse((c) => {
    const m = c as THREE.SkinnedMesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    if (m.isSkinnedMesh) m.skeleton.dispose();
    for (const mt of Array.isArray(m.material) ? m.material : [m.material]) {
      (mt as THREE.MeshStandardMaterial).map?.dispose();
      mt.dispose();
    }
  });
  const apply = (p: Pose) => {
    if (rig) {
      // Kaki model lebih pendek dari kerangka BODY: saat berdiri tinggi pinggul mengikuti panjang kaki
      // model, saat duduk mengikuti tinggi dudukan yang sebenarnya.
      const stand = p.hips * (rig.rest / BODY.hips), sit = p.hips - BODY.seatPad + MODEL_SEAT_PAD;
      rig.hips.position.y = stand + (sit - stand) * p.seated;
      rig.spine.rotation.x = -p.lean;
      rig.thighL.rotation.x = p.legL; rig.thighR.rotation.x = p.legR;
      rig.shinL.rotation.x = -p.kneeL; rig.shinR.rotation.x = -p.kneeR;
      return;
    }
    body.position.y = p.hips;
    // Kaki/lengan positif = ke depan (-Z); lutut menekuk ke belakang, siku ke depan, badan condong ke depan.
    spine.rotation.x = -p.lean;
    legL.hip.rotation.x = p.legL; legR.hip.rotation.x = p.legR;
    legL.knee.rotation.x = -p.kneeL; legR.knee.rotation.x = -p.kneeR;
    for (const [a, swing, bend] of [[armL, p.armL, p.elbowL], [armR, p.armR, p.elbowR]] as const) {
      // Tangan di saku: siku sedikit keluar, lengan bawah masuk ke arah pinggul.
      a.shoulder.rotation.set(swing, 0, a.side * (0.07 - 0.03 * p.pocket));
      a.elbow.rotation.set(bend, 0, -a.side * 0.3 * p.pocket);
    }
  };
  new GLTFLoader().load(MODEL_URL, (gltf) => {
    const scene = gltf.scene;
    const bone = (name: string) => scene.getObjectByName(name);
    const hips = bone("Hips"), sp = bone("Spine"), thighL = bone("ThighL"), shinL = bone("ShinL"), thighR = bone("ThighR"), shinR = bone("ShinR");
    if (gone || !hips || !sp || !thighL || !shinL || !thighR || !shinR) return free(scene);
    scene.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = true;
      m.frustumCulled = false; // kotak batas jala bertulang tidak mengikuti pose
    });
    model = scene;
    rig = { hips, spine: sp, thighL, shinL, thighR, shinR, rest: hips.position.y };
    root.remove(simple);
    root.add(scene);
    if (cur) apply(cur);
  }, undefined, () => { /* gagal dimuat: versi sederhana tetap dipakai */ });

  return {
    root,
    blob,
    pose(target, k) {
      if (!cur) cur = { ...target };
      else for (const key of Object.keys(target) as (keyof Pose)[]) cur[key] += (target[key] - cur[key]) * k;
      apply(cur);
    },
    dispose() {
      gone = true;
      if (model) free(model);
      for (const o of owned) o.dispose();
    },
  };
}

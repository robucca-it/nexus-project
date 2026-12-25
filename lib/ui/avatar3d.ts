// Avatar Tur 3D: manekin bersendi dari bentuk dasar Three.js, tanpa berkas model tambahan.
// Pose dihitung di tour3d.ts (bisa diuji); di sini hanya dipasang ke sendi dan dihaluskan.
import * as THREE from "three";
import { BODY, type Pose } from "./tour3d.ts";

export type Avatar = {
  root: THREE.Group;
  /** Bayangan bulat di lantai: menapakkan avatar saat bayangan matahari mati atau terhalang atap. */
  blob: THREE.Mesh;
  /** Geser pose saat ini menuju `target`; `k` = 0..1 (1 = langsung). */
  pose(target: Pose, k: number): void;
  dispose(): void;
};

const SKIN = 0xe7ded2, SHIRT = 0x2f6fed, PANTS = 0x2a2e36, SHOE = 0xf3f3f1, HAIR = 0x3a2f2a;

export function createAvatar(scale: number): Avatar {
  const owned: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];
  const mat = (color: number, roughness = 0.82) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
    owned.push(m);
    return m;
  };
  const skin = mat(SKIN, 0.7), shirt = mat(SHIRT), pants = mat(PANTS), shoe = mat(SHOE, 0.6), hair = mat(HAIR, 0.9);
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
    owned.push(g);
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = true;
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
  const body = joint(root, 0, BODY.hips);
  body.add(mesh(new THREE.CapsuleGeometry(0.1, 0.1, 4, 12), pants, 0, 0.01, 0).rotateZ(Math.PI / 2));

  const spine = joint(body, 0, 0.04);
  const torso = mesh(new THREE.CapsuleGeometry(0.135, 0.26, 6, 14), shirt, 0, 0.27, 0);
  torso.scale.set(1.18, 1, 0.78);
  spine.add(torso);
  spine.add(mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.08, 10), skin, 0, 0.5, 0));
  const head = joint(spine, 0, 0.64);
  head.add(mesh(new THREE.SphereGeometry(0.105, 20, 14), skin));
  const cap = mesh(new THREE.SphereGeometry(0.11, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), hair, 0, 0.012, 0.012);
  head.add(cap);

  const arm = (side: number) => {
    const shoulder = joint(spine, side * 0.2, 0.44);
    shoulder.rotation.z = side * 0.07;
    shoulder.add(limb(0.05, 0.29, shirt));
    const elbow = joint(shoulder, 0, -0.28);
    elbow.add(limb(0.042, 0.26, skin));
    elbow.add(mesh(new THREE.SphereGeometry(0.048, 10, 8), skin, 0, -0.28, 0));
    return { shoulder, elbow };
  };
  const leg = (side: number) => {
    const hip = joint(body, side * 0.09, -0.02);
    hip.add(limb(0.072, BODY.thigh + 0.04, pants));
    const knee = joint(hip, 0, -BODY.thigh);
    knee.add(limb(0.058, BODY.shin, pants));
    const foot = mesh(new THREE.CapsuleGeometry(0.05, 0.13, 4, 8), shoe, 0, -BODY.shin + 0.03, -0.055);
    foot.rotation.x = Math.PI / 2;
    knee.add(foot);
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
  return {
    root,
    blob,
    pose(target, k) {
      if (!cur) cur = { ...target };
      else for (const key of Object.keys(target) as (keyof Pose)[]) cur[key] += (target[key] - cur[key]) * k;
      const p = cur;
      body.position.y = p.hips;
      // Kaki/lengan positif = ke depan (-Z); lutut menekuk ke belakang, siku ke depan, badan condong ke depan.
      spine.rotation.x = -p.lean;
      legL.hip.rotation.x = p.legL; legR.hip.rotation.x = p.legR;
      legL.knee.rotation.x = -p.kneeL; legR.knee.rotation.x = -p.kneeR;
      armL.shoulder.rotation.x = p.armL; armR.shoulder.rotation.x = p.armR;
      armL.elbow.rotation.x = p.elbowL; armR.elbow.rotation.x = p.elbowR;
    },
    dispose() {
      for (const o of owned) o.dispose();
    },
  };
}

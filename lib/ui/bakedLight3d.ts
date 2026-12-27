// Cahaya tertanam di model Tur 3D: pantulan matahari, langit, dan lampu yang sudah dihitung di Blender,
// jadi ruangan tampak nyata tanpa beban hitungan di browser. Model tanpa cahaya tertanam tidak tersentuh.
//
// Isi berkas GLB (dibuat skrip bake, lihat catatan proyek):
// - simpul teratas `extras.cahaya`: skala cahaya, arah + warna + kuat matahari, dan pajanan;
// - bahan `extras.cahaya = "peta"`: peta cahaya (sRGB) di slot occlusionTexture, memakai TEXCOORD_1;
// - bahan `extras.cahaya = "titik"`: cahaya per titik di atribut `_LIGHT` (akar kuadrat, 8 bit).
// Matahari langsung tidak ikut tertanam: ia tetap cahaya hidup, supaya avatar dan pintu berbayangan.
import * as THREE from "three";

export type BakedLight = { scale: number; exposure: number; sunDir: THREE.Vector3; sunColor: THREE.Color; sunPower: number };

const num = (v: unknown, min: number, max: number): number | null => (typeof v === "number" && v >= min && v <= max ? v : null);
const triple = (v: unknown, max: number): [number, number, number] | null =>
  Array.isArray(v) && v.length === 3 && v.every((n) => num(n, -max, max) !== null) ? (v as [number, number, number]) : null;

/** Membaca keterangan cahaya dari `extras`. Isi berkas tidak dipercaya: yang tidak lengkap dianggap tidak ada. */
export function readBaked(extras: unknown): BakedLight | null {
  const c = (extras as { cahaya?: unknown } | null | undefined)?.cahaya as Record<string, unknown> | undefined;
  if (!c || typeof c !== "object" || c.v !== 1) return null;
  const scale = num(c.skala, 0.01, 100), exposure = num(c.pajanan, 0.05, 20), power = num(c.kuat, 0, 100);
  const dir = triple(c.matahari, 1), color = triple(c.warna, 1);
  if (scale === null || exposure === null || power === null || !dir || !color || dir[1] <= 0.05) return null;
  return { scale, exposure, sunDir: new THREE.Vector3(...dir).normalize(), sunColor: new THREE.Color(...color), sunPower: power };
}

// Bagian cahaya sekitar Three.js, dengan cahaya tertanam menggantikan cahaya lingkungan yang rata. Pantulan
// lingkungan mengikuti terang setempat, supaya benda di sudut gelap tidak berkilau seperti di luar ruangan.
/** Terang rata-rata lingkungan bawaan penampil (RoomEnvironment), pembanding untuk terang setempat. */
export const ENV_MEAN = 1.6;
const AMBIENT = /* glsl */ `
  vec3 bakedIrradiance = BAKED;
  irradiance += bakedIrradiance;
  #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
    radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness ) / max( envMapIntensity, 0.001 )
      * min( bakedIrradiance / ${(ENV_MEAN * Math.PI).toFixed(4)}, vec3( 0.5 ) );
  #endif`;

function patch(mat: THREE.MeshStandardMaterial, scale: number, map: boolean) {
  const source = map ? `texture2D( lightMap, vLightMapUv ).rgb * ${(scale * Math.PI).toFixed(5)}` : "vBaked";
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <lights_fragment_maps>", AMBIENT.replace("BAKED", source));
    if (map) return;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 _light;\nvarying vec3 vBaked;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>\nvBaked = _light.rgb * _light.rgb * ${(scale * Math.PI).toFixed(5)};`);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vBaked;");
  };
  mat.customProgramCacheKey = () => `cahaya-${map}-${scale}`;
}

/** Memasang cahaya tertanam ke bahan model. null = model ini tidak membawanya. */
export function applyBaked(model: THREE.Object3D): BakedLight | null {
  let baked: BakedLight | null = null;
  model.traverse((o) => { baked ??= readBaked(o.userData); });
  const light = baked as BakedLight | null;
  if (!light) return null;
  const done = new Set<THREE.Material>();
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (!mat.isMeshStandardMaterial || done.has(mat)) return;
    const kind = mat.userData.cahaya;
    if (kind === "peta" && mat.aoMap && mesh.geometry.attributes.uv1) {
      const map = mat.aoMap;
      map.colorSpace = THREE.SRGBColorSpace;
      map.generateMipmaps = false;
      map.needsUpdate = true;
      mat.lightMap = map;
      mat.aoMap = null;
      mat.shadowSide = THREE.DoubleSide; // permukaan satu sisi tetap menahan cahaya dari kedua arah
      patch(mat, light.scale, true);
    } else if (kind === "titik" && mesh.geometry.attributes._light) {
      patch(mat, light.scale, false);
    } else return;
    mat.needsUpdate = true;
    done.add(mat);
  });
  return done.size ? light : null;
}

/** Pembaca terang di satu titik permukaan (0 = gelap), untuk menyamakan avatar dengan ruangannya. */
export function lightReader(scale: number): (hit: THREE.Intersection) => number | null {
  const SIZE = 1024;
  const cache = new Map<unknown, Uint8ClampedArray | null>(); // per gambar: salinan tekstur berbagi sumber yang sama
  const linear = Array.from({ length: 256 }, (_, i) => (i <= 10 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
  const pixels = (map: THREE.Texture): Uint8ClampedArray | null => {
    let px = cache.get(map.source);
    if (px !== undefined) return px;
    px = null;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = SIZE;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(map.image as CanvasImageSource, 0, 0, SIZE, SIZE);
        px = ctx.getImageData(0, 0, SIZE, SIZE).data;
      }
    } catch { /* gambar tidak bisa dibaca: avatar memakai terang bawaan */ }
    cache.set(map.source, px);
    return px;
  };
  return (hit) => {
    const mesh = (hit.object.userData.src ?? hit.object) as THREE.Mesh;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (Array.isArray(mat) || !hit.face) return null;
    const dot = mesh.geometry.attributes._light;
    if (mat.userData.cahaya === "titik" && dot) {
      const i = hit.face.a;
      return ((dot.getX(i) ** 2 + dot.getY(i) ** 2 + dot.getZ(i) ** 2) / 3) * scale;
    }
    if (mat.userData.cahaya !== "peta" || !mat.lightMap || !hit.uv1) return null;
    const px = pixels(mat.lightMap);
    if (!px) return null;
    const x = Math.min(SIZE - 1, Math.max(0, Math.floor(hit.uv1.x * SIZE))), y = Math.min(SIZE - 1, Math.max(0, Math.floor(hit.uv1.y * SIZE)));
    const i = (y * SIZE + x) * 4;
    return ((linear[px[i]] + linear[px[i + 1]] + linear[px[i + 2]]) / 3) * scale;
  };
}

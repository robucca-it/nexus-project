// Cahaya tertanam di model Tur 3D: pantulan matahari, langit, dan lampu yang sudah dihitung di Blender,
// jadi ruangan tampak nyata tanpa beban hitungan di browser. Model tanpa cahaya tertanam tidak tersentuh.
//
// Isi berkas GLB (dibuat skrip bake, lihat catatan proyek):
// - simpul teratas `extras.cahaya`: skala cahaya, arah + warna + kuat matahari, dan pajanan;
// - bahan `extras.cahaya = "peta"`: peta cahaya (sRGB) di slot occlusionTexture, memakai TEXCOORD_1;
// - bahan `extras.cahaya = "titik"`: cahaya per titik di atribut `_LIGHT` (akar kuadrat, 8 bit);
// - bahan `extras.relief` dan `extras.ragam` (boleh tidak ada): tonjolan dan kilap yang mengikuti motif teksturnya.
// Matahari langsung tidak ikut tertanam: ia tetap cahaya hidup, supaya avatar dan pintu berbayangan.
import * as THREE from "three";
import { FACE_VIEWER, ROOM_PARS, createRoom, reflectRoom, type Room } from "./room3d.ts";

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

/** Terang rata-rata langit bawaan penampil (sky3d.ts), pembanding untuk terang setempat. */
export const SKY_MEAN = 0.75;

// Bagian cahaya sekitar Three.js, dengan cahaya tertanam menggantikan cahaya lingkungan yang rata. Pantulan
// ruangan mengikuti terang setempat: benda di sudut gelap tidak berkilau seperti di luar ruangan. Permukaan yang
// licin (kaca cermin, baja) memakai pantulannya apa adanya.
const AMBIENT = /* glsl */ `
  vec3 bakedIrradiance = BAKED;
  #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
    vec3 roomFlat = roomGlow( nonPerturbedNormal );
    #ifdef RELIEF
      bakedIrradiance *= clamp( luminance( roomGlow( normal ) ) / max( luminance( roomFlat ), 1e-3 ), 0.6, 1.5 );
    #endif
    float roomShare = clamp( luminance( bakedIrradiance ) / max( luminance( roomFlat ), 1e-3 ), 0.0, 2.5 );
    radiance += roomShine( geometryViewDir, geometryNormal, material.roughness ) * mix( 1.0, roomShare, smoothstep( 0.05, 0.4, material.roughness ) );
  #endif
  irradiance += bakedIrradiance;`;

// Tonjolan halus dari motif teksturnya sendiri: beton berpori, serat kayu, dan anyaman menangkap cahaya, dan
// kilapnya tidak seragam. `relief` = tinggi tonjolan (mm), `ragam` = seberapa jauh kilap mengikuti motif.
const RELIEF_PARS = /* glsl */ `
  uniform float relief;
  uniform float ragam;
  float grainAt( const in vec2 uv ) { return sqrt( luminance( texture2D( map, uv ).rgb ) ); }
  vec3 reliefNormal( const in vec3 n, const in float faceDirection ) {
    vec2 ux = dFdx( vMapUv ), uy = dFdy( vMapUv );
    vec3 px = dFdx( - vViewPosition ), py = dFdy( - vViewPosition );
    float h = grainAt( vMapUv ), hx = grainAt( vMapUv + ux ) - h, hy = grainAt( vMapUv + uy ) - h;
    vec3 rx = cross( py, n ), ry = cross( n, px );
    float det = dot( px, rx ) * faceDirection;
    return normalize( abs( det ) * n - sign( det ) * ( hx * rx + hy * ry ) * relief );
  }`;

// Nilai antartitik diambil di bagian piksel yang benar-benar tertutup segitiganya. Tanpa ini, pipa dan rangka yang
// lebih tipis dari satu piksel memakai nilai di luar segitiga dan muncul sebagai bintik putih atau hitam.
const inside = (stage: "vertex" | "fragment") => (shader: string, part: "uv" | "color" | "normal") => shader.replace(
  `#include <${part}_pars_${stage}>`, THREE.ShaderChunk[`${part}_pars_${stage}`].replace(/\bvarying\b/g, "centroid varying"));

function patch(mat: THREE.MeshStandardMaterial, scale: number, map: boolean, room: Room, unit: number) {
  const source = map ? `texture2D( lightMap, vLightMapUv ).rgb * ${(scale * Math.PI).toFixed(5)}` : "vBaked";
  const relief = mat.map ? num(mat.userData.relief, 0, 20) ?? 0 : 0, ragam = mat.map ? num(mat.userData.ragam, 0, 1) ?? 0 : 0;
  const grain = relief > 0 || ragam > 0;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, room, { relief: { value: (relief / 1000) * unit }, ragam: { value: ragam } });
    const swap = (from: string, to: string) => { shader.fragmentShader = shader.fragmentShader.replace(from, to); };
    swap("#include <envmap_physical_pars_fragment>", ROOM_PARS);
    swap("#include <normal_fragment_begin>", FACE_VIEWER);
    swap("#include <lights_fragment_maps>", AMBIENT.replace("BAKED", source));
    // Mewarnai benda bisa melepas teksturnya (editor3d.ts), jadi tonjolannya mengikuti ada tidaknya tekstur.
    if (grain) {
      swap("void main() {", `#ifdef USE_MAP\n#define RELIEF\n${RELIEF_PARS}\n#endif\nvoid main() {`);
      swap("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        #ifdef RELIEF
          roughnessFactor = clamp( roughnessFactor * ( 1.0 + ragam * ( grainAt( vMapUv ) - 0.55 ) * 2.0 ), 0.03, 1.0 );
        #endif`);
      swap("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        #ifdef RELIEF
          normal = reliefNormal( normal, faceDirection );
        #endif`);
    }
    shader.vertexShader = (["uv", "color", "normal"] as const).reduce(inside("vertex"), shader.vertexShader);
    shader.fragmentShader = (["uv", "color", "normal"] as const).reduce(inside("fragment"), shader.fragmentShader);
    if (map) return;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 _light;\ncentroid varying vec3 vBaked;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>\nvBaked = _light.rgb * _light.rgb * ${(scale * Math.PI).toFixed(5)};`);
    swap("#include <common>", "#include <common>\ncentroid varying vec3 vBaked;");
  };
  mat.customProgramCacheKey = () => `cahaya-${map}-${scale}-${grain}`;
}

/** Memasang cahaya tertanam ke bahan model. null = model ini tidak membawanya. `unit` = satu meter dalam satuan model. */
export function applyBaked(model: THREE.Object3D, room: Room = createRoom(), unit = 1): BakedLight | null {
  let baked: BakedLight | null = null;
  model.traverse((o) => { baked ??= readBaked(o.userData); });
  const light = baked as BakedLight | null;
  if (!light) return null;
  const done = new Set<THREE.Material>(), others: THREE.MeshStandardMaterial[] = [];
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
      patch(mat, light.scale, true, room, unit);
    } else if (kind === "titik" && mesh.geometry.attributes._light) {
      patch(mat, light.scale, false, room, unit);
    } else if (!kind) {
      others.push(mat); // kaca: tidak membawa cahaya, tetapi ikut memantulkan ruangannya
      return;
    } else return;
    mat.needsUpdate = true;
    done.add(mat);
  });
  if (!done.size) return null;
  for (const mat of new Set(others)) reflectRoom(mat, room);
  return light;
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

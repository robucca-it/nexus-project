// Pantulan ruangan untuk model dengan cahaya tertanam. Sekeliling avatar dipotret ke enam arah, lalu potret itu
// dipakai semua bahan sebagai pantulan: lantai beton memantulkan jendela, kaca memantulkan ruangannya, dan avatar
// diterangi cahaya yang benar-benar ada di tempatnya berdiri. Potret disimpan per tempat dan berganti perlahan.
import * as THREE from "three";

/** Pantulan yang sedang dipakai (indeks 0) dan yang menggantikannya (indeks 1), dibaca semua bahan sekaligus. */
export type Room = {
  roomA: { value: THREE.Texture | null }; roomB: { value: THREE.Texture | null }; roomMix: { value: number };
  /** Kekuatan pantulan. Di bawah 1 untuk langit yang terpaksa dipantulkan di dalam ruangan. */
  roomPower: { value: number };
  roomAt: { value: THREE.Vector3[] }; roomMin: { value: THREE.Vector3[] }; roomMax: { value: THREE.Vector3[] };
};
const FAR = 1e4; // kotak ruangan tanpa batas: pantulan langit
const both = (v: number) => [0, 1].map(() => new THREE.Vector3(v, v, v));
export const createRoom = (): Room => ({
  roomA: { value: null }, roomB: { value: null }, roomMix: { value: 0 }, roomPower: { value: 1 },
  roomAt: { value: both(0) }, roomMin: { value: both(-FAR) }, roomMax: { value: both(FAR) },
});
/** Kekuatan pantulan langit untuk bagian dalam bangunan. Langit penuh di sana membuat kayu dan warna tua tampak pucat. */
export const SKY_INSIDE = 0.25;
/** Memakai satu pantulan tetap (langit) tanpa potret ruangan. */
export function setSky(room: Room, env: THREE.Texture, power = 1) {
  room.roomPower.value = power;
  room.roomA.value = room.roomB.value = env;
  room.roomMix.value = 0;
  for (const i of [0, 1]) { room.roomAt.value[i].setScalar(0); room.roomMin.value[i].setScalar(-FAR); room.roomMax.value[i].setScalar(FAR); }
}

// Pengganti envmap_physical_pars_fragment: arah pantulan dikoreksi dengan kotak ruangannya, supaya pantulan jendela
// jatuh di tempat yang benar, bukan seolah-olah berada tak terhingga jauhnya.
export const ROOM_PARS = /* glsl */ `
#ifdef USE_ENVMAP
  uniform samplerCube roomA;
  uniform samplerCube roomB;
  uniform float roomMix;
  uniform float roomPower;
  uniform vec3 roomAt[ 2 ];
  uniform vec3 roomMin[ 2 ];
  uniform vec3 roomMax[ 2 ];
  vec3 roomBend( const in vec3 p, const in vec3 d, const in vec3 at, const in vec3 lo, const in vec3 hi ) {
    vec3 q = clamp( p, lo, hi ), k = 1.0 / ( d + vec3( 1e-5 ) ), t = max( ( hi - q ) * k, ( lo - q ) * k );
    return q + d * min( t.x, min( t.y, t.z ) ) - at;
  }
  vec3 roomLook( const in vec3 d, const in float lod ) {
    vec3 p = cameraPosition - ( vec4( vViewPosition, 0.0 ) * viewMatrix ).xyz;
    vec3 c = textureLod( roomA, roomBend( p, d, roomAt[ 0 ], roomMin[ 0 ], roomMax[ 0 ] ), lod ).rgb;
    if ( roomMix > 0.0 ) c = mix( c, textureLod( roomB, roomBend( p, d, roomAt[ 1 ], roomMin[ 1 ], roomMax[ 1 ] ), lod ).rgb, roomMix );
    return c;
  }
  vec3 roomGlow( const in vec3 normal ) {
    vec3 n = ( vec4( normal, 0.0 ) * viewMatrix ).xyz;
    return PI * mix( textureLod( roomA, n, ENVMAP_MAX_LOD ).rgb, textureLod( roomB, n, ENVMAP_MAX_LOD ).rgb, roomMix );
  }
  vec3 roomShine( const in vec3 viewDir, const in vec3 normal, const in float roughness ) {
    vec3 r = normalize( mix( reflect( - viewDir, normal ), normal, pow4( roughness ) ) );
    return roomPower * roomLook( ( vec4( r, 0.0 ) * viewMatrix ).xyz, roughnessToMip( roughness ) );
  }
  vec3 getIBLIrradiance( const in vec3 normal ) { return roomGlow( normal ) * envMapIntensity; }
  vec3 getIBLRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness ) { return roomShine( viewDir, normal, roughness ) * envMapIntensity; }
#endif`;

// Di model hasil ekspor, sebagian segitiga bahan dua sisi menyimpan normal yang berlawanan dengan sisinya. Normalnya
// dibalik ke sisi yang terlihat; tanpa ini bidang itu tampak seperti cermin dan gelap saat terkena matahari.
export const FACE_VIEWER = /* glsl */ `#include <normal_fragment_begin>
  #ifdef DOUBLE_SIDED
    if ( dot( normal, cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) ) < 0.0 ) { normal = - normal; nonPerturbedNormal = normal; }
  #endif`;

/** Bahan biasa (kaca, avatar) ikut memakai pantulan ruangan. */
export function reflectRoom(mat: THREE.MeshStandardMaterial, room: Room) {
  // Kaca: pantulannya tidak ikut menipis bersama tembus pandangnya, dan menguat saat dilihat menyamping.
  const glass = mat.transparent && !mat.map && mat.opacity < 1;
  if (glass) mat.premultipliedAlpha = true;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, room);
    shader.fragmentShader = shader.fragmentShader.replace("#include <envmap_physical_pars_fragment>", ROOM_PARS).replace("#include <normal_fragment_begin>", FACE_VIEWER);
    // Hanya saat digambar ke gambar bernilai cahaya asli (post3d.ts). Langsung ke layar, penjumlahan setelah warna diolah membuat kaca memutih.
    if (glass) shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", /* glsl */ `
      #ifdef TONE_MAPPING
        gl_FragColor = vec4( outgoingLight, diffuseColor.a );
      #else
        float rim = pow( 1.0 - saturate( abs( dot( normal, geometryViewDir ) ) ), 5.0 );
        gl_FragColor = vec4( totalDiffuse * diffuseColor.a + totalSpecular + totalEmissiveRadiance, mix( diffuseColor.a, 1.0, rim ) );
      #endif`).replace("#include <premultiplied_alpha_fragment>", /* glsl */ `
      #ifdef TONE_MAPPING
        gl_FragColor.rgb *= gl_FragColor.a;
      #endif`);
  };
  mat.customProgramCacheKey = () => `ruang-${glass}`;
  mat.needsUpdate = true;
}

type Hit = { distance: number };
type Ctx = {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; room: Room; unit: number;
  cast(from: THREE.Vector3, dir: THREE.Vector3, far: number): Hit[];
  /** Menyembunyikan avatar dan piringan matahari selama memotret; mengembalikan fungsi pemulihnya. */
  hide(): () => void;
};
type Shot = { at: THREE.Vector3; min: THREE.Vector3; max: THREE.Vector3; target: THREE.WebGLCubeRenderTarget; used: number };
export type Probes = {
  /** Dipanggil tiap gambar. Benar selama masih memotret atau berganti pantulan. */
  update(eye: THREE.Vector3, dt: number): boolean;
  /** Benda diwarnai atau dipindah: semua dipotret ulang, dan pantulan lama tetap tampil sampai gantinya siap. */
  renew(): void;
  /** Keluar dari tur: semua potret dibuang. */
  clear(): void;
  dispose(): void;
};
const SIZE = 256, KEEP = 10, FADE = 0.6;
const AXES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((a) => new THREE.Vector3(...a));

export function createProbes({ renderer, scene, room, unit, cast, hide }: Ctx): Probes {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const raw = new THREE.WebGLCubeRenderTarget(SIZE, { type: THREE.HalfFloatType });
  const cube = new THREE.CubeCamera(0.05 * unit, 400 * unit, raw);
  cube.coordinateSystem = renderer.coordinateSystem;
  cube.updateCoordinateSystem();
  let shots: Shot[] = [], now: Shot | null = null, next: Shot | null = null, face = -1, clock = 0, blank = true;
  const dir = new THREE.Vector3(), side = new THREE.Vector3();

  // Jarak ke dinding, lantai, dan plafon: nilai tengah dari beberapa sinar supaya tiang atau kursi tidak dianggap dinding.
  const reach = (at: THREE.Vector3, axis: THREE.Vector3): number => {
    const all: number[] = [];
    for (let i = 0; i < 9; i++) {
      side.set(Math.cos(i * 2.4), Math.sin(i * 2.4), Math.cos(i * 1.7)).multiplyScalar(0.12 * Math.sqrt(i));
      dir.copy(axis).add(side.addScaledVector(axis, -side.dot(axis))).normalize();
      const h = cast(at, dir, 40 * unit)[0];
      all.push(h ? h.distance * dir.dot(axis) : 40 * unit);
    }
    return Math.max(all.sort((a, b) => a - b)[4], 0.4 * unit);
  };
  const place = (i: 0 | 1, s: Shot) => {
    (i ? room.roomB : room.roomA).value = s.target.texture;
    room.roomAt.value[i].copy(s.at);
    room.roomMin.value[i].copy(s.min);
    room.roomMax.value[i].copy(s.max);
  };
  const clearSight = (a: THREE.Vector3, b: THREE.Vector3) => {
    const len = dir.subVectors(b, a).length();
    return len < 1e-3 || !cast(a, dir.divideScalar(len), len).length;
  };
  /** Potret tersimpan terdekat yang seruangan. */
  const nearest = (eye: THREE.Vector3): Shot | null => {
    const close = shots.filter((s) => s.at.distanceTo(eye) < 1.3 * unit).sort((a, b) => a.at.distanceTo(eye) - b.at.distanceTo(eye));
    return close.find((s) => clearSight(eye, s.at)) ?? null;
  };
  const fits = (s: Shot, eye: THREE.Vector3) => {
    const far = s.at.distanceTo(eye);
    return s.used > 0 && (far < 0.8 * unit || (far < 2.4 * unit && clearSight(eye, s.at)));
  };
  const show = (s: Shot) => {
    s.used = ++clock;
    if (blank) { place(0, s); place(1, s); now = s; blank = false; room.roomMix.value = 0; return; }
    place(1, s);
    next = s;
    room.roomMix.value = 1e-3;
  };
  const take = (eye: THREE.Vector3) => {
    const undo = hide(), auto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    if (face < 0) {
      cube.position.copy(eye);
      cube.updateMatrixWorld(true);
      face = 0;
      renderer.shadowMap.needsUpdate = true; // bayangan tanpa avatar
    }
    // Yang pertama dipotret sekaligus supaya tur tidak mulai dengan pantulan langit di dalam ruangan.
    do {
      renderer.setRenderTarget(raw, face);
      renderer.render(scene, cube.children[face] as THREE.PerspectiveCamera);
    } while (++face < 6 && blank);
    renderer.shadowMap.autoUpdate = auto;
    undo();
    if (face === 6) {
      face = -1;
      const at = cube.position.clone(), far = AXES.map((a) => reach(at, a));
      const old = shots.length >= KEEP ? shots.filter((s) => s !== now && s !== next).sort((a, b) => a.used - b.used)[0] : undefined;
      if (old) shots = shots.filter((s) => s !== old);
      const target = pmrem.fromCubemap(raw.texture as THREE.CubeTexture, old?.target ?? null);
      const s: Shot = { at, min: new THREE.Vector3(at.x - far[1], at.y - far[3], at.z - far[5]), max: new THREE.Vector3(at.x + far[0], at.y + far[2], at.z + far[4]), target, used: 0 };
      shots.push(s);
      show(s);
    }
    renderer.setRenderTarget(null);
  };
  return {
    update(eye, dt) {
      if (next) {
        room.roomMix.value = Math.min(1, room.roomMix.value + dt / FADE);
        if (room.roomMix.value >= 1) {
          place(0, next);
          if (now && !shots.includes(now)) now.target.dispose();
          now = next;
          next = null;
          room.roomMix.value = 0;
        }
        return true;
      }
      if (face < 0 && now && fits(now, eye)) return false;
      const kept = face < 0 ? nearest(eye) : null;
      if (kept && kept !== now) show(kept); else take(eye);
      return true;
    },
    renew() {
      for (const s of shots) if (s === now || s === next) s.used = -1; else s.target.dispose();
      shots = [];
      face = -1;
    },
    clear() {
      for (const s of new Set([...shots, now, next])) s?.target.dispose();
      shots = [];
      now = next = null;
      face = -1;
      blank = true;
    },
    dispose() {
      this.clear();
      raw.dispose();
      pmrem.dispose();
    },
  };
}

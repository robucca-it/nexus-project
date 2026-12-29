// Langit untuk Tur 3D: kubah langit dengan awan tipis, dan pantulannya untuk bahan yang mengilap.
import * as THREE from "three";

const SKY = { zenith: 0x4f8fd8, horizon: 0xdfeaf5, ground: 0xb9bdb2, power: 1 };
// Langit sore untuk model dengan cahaya tertanam: warnanya sama dengan langit yang dipakai saat cahayanya dihitung,
// jadi terang di luar jendela sesuai dengan terang yang masuk ke ruangan.
const WARM = { zenith: new THREE.Color(0.34, 0.55, 0.95), horizon: new THREE.Color(1, 0.86, 0.7), ground: 0xa39c8e, power: 1.15 };
export type Sky = {
  dome: THREE.Mesh; horizon: THREE.Color; ground: THREE.Color;
  /** Piringan matahari disembunyikan saat langit dipotret untuk pantulan: cahayanya sudah dihitung sendiri. */
  disc(on: boolean): void;
  dispose(): void;
};

export function createSky(sunDir: THREE.Vector3, warm: boolean): Sky {
  const from = warm ? WARM : SKY;
  const horizon = new THREE.Color(from.horizon).multiplyScalar(from.power), ground = new THREE.Color(from.ground);
  const uniforms = {
    zenith: { value: new THREE.Color(from.zenith).multiplyScalar(from.power) }, horizon: { value: horizon }, ground: { value: ground },
    sunDir: { value: sunDir }, disc: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position.z = gl_Position.w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 zenith; uniform vec3 horizon; uniform vec3 ground; uniform vec3 sunDir; uniform float disc;
      varying vec3 vDir;
      float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float puff(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 5; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.0; a *= 0.5; }
        return v;
      }
      void main() {
        vec3 d = normalize(vDir);
        float up = max(d.y, 0.0), s = max(dot(d, sunDir), 0.0);
        vec3 col = mix(horizon, zenith, clamp(up / 0.75, 0.0, 1.0));
        if (d.y > 0.02) {
          vec2 p = d.xz / (d.y + 0.18) * 1.5;
          float c = puff(p + 0.6 * puff(p * 0.7)), body = smoothstep(0.46, 0.78, c) * smoothstep(0.02, 0.22, d.y);
          vec3 lit = mix(vec3(1.05, 1.0, 0.96), vec3(1.7, 1.45, 1.2), pow(s, 6.0)) * mix(1.0, 0.72, smoothstep(0.6, 0.95, c));
          col = mix(col, lit * dot(horizon, vec3(0.33)), body * 0.75);
        }
        col = mix(col, ground, smoothstep(0.0, -0.06, d.y));
        col += vec3(1.0, 0.88, 0.7) * (pow(s, 14.0) * 0.18 + disc * (smoothstep(0.99986, 0.99992, s) * 40.0 + pow(s, 1200.0) * 2.5));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
  dome.frustumCulled = false;
  dome.renderOrder = 1000; // setelah semua benda padat, jadi hanya digambar di tempat yang kosong
  return {
    dome, horizon, ground,
    disc(on) { uniforms.disc.value = on ? 1 : 0; },
    dispose() { dome.geometry.dispose(); mat.dispose(); },
  };
}

/** Pantulan langit untuk bahan mengilap di luar ruangan. */
export function skyLight(pmrem: THREE.PMREMGenerator, sky: Sky): THREE.WebGLRenderTarget | THREE.WebGLCubeRenderTarget {
  const scene = new THREE.Scene();
  sky.disc(false);
  scene.add(sky.dome);
  const target = pmrem.fromScene(scene);
  scene.remove(sky.dome);
  sky.disc(true);
  return target;
}

// Pengolahan gambar Tur 3D dan Model 3D di komputer: bayangan kontak di celah dan di bawah perabot, pendar halus
// di sekitar jendela dan lampu, lalu warna seperti kamera. Adegan digambar dulu ke gambar bernilai cahaya asli
// (tidak terpotong di putih), baru diubah menjadi warna layar. HP dan komputer yang lambat memakai jalur langsung.
import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

// Warna seperti kamera (AgX): sorotan jendela melembut ke putih, bukan terpotong. Terangnya disamakan dengan render
// rujukan dari Blender pada pajanan yang sama, lalu kontrasnya dinaikkan dengan kurva S di sekitar abu-abu tengah,
// karena foto bangunan lebih pekat daripada render mentah. Dipasang di slot "Custom" Three.js supaya jalur langsung
// memberi warna yang sama.
const LOOK = /* glsl */ `vec3 CustomToneMapping( vec3 color ) {
  vec3 c = pow( AgXToneMapping( color * 1.75 ), vec3( 1.18 / 2.2 ) );
  const float mid = 0.42, k = 1.35;
  float l = clamp( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ), 1e-4, 1.0 );
  float t = l < mid ? mid * pow( l / mid, k ) : 1.0 - ( 1.0 - mid ) * pow( ( 1.0 - l ) / ( 1.0 - mid ), k );
  return pow( clamp( t + ( c * t / l - t ) * 1.15, 0.0, 1.0 ), vec3( 2.2 ) );
}`;
const BLANK = "vec3 CustomToneMapping( vec3 color ) { return color; }";
/** Menyalakan warna seperti kamera pada renderer. */
export function cameraLook(renderer: THREE.WebGLRenderer) {
  THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(BLANK, LOOK);
  renderer.toneMapping = THREE.CustomToneMapping;
}

const VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;
const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, more: THREE.ShaderMaterialParameters = {}) =>
  new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...more });

// Bayangan kontak (Scalable Ambient Obscurance, McGuire dkk. 2012) pada setengah ukuran layar.
const AO = /* glsl */ `
  uniform sampler2D tDepth; uniform mat4 inv; uniform vec2 px; uniform float radius; uniform float reach;
  varying vec2 vUv;
  const int N = 14;
  // Tepat di tengah titik gambarnya: kedalaman tidak boleh dibaca di batas antara dua titik.
  vec3 at( vec2 uv ) { uv = ( floor( uv / px + 0.01 ) + 0.5 ) * px; vec4 p = inv * vec4( vec3( uv, texture2D( tDepth, uv ).x ) * 2.0 - 1.0, 1.0 ); return p.xyz / p.w; }
  void main() {
    vec3 p = at( vUv );
    float size = reach / - p.z;
    if ( texture2D( tDepth, vUv + 0.5 * px ).x >= 1.0 || size * 0.5 / px.y < 1.5 ) { gl_FragColor = vec4( 1.0, - p.z, 0.0, 1.0 ); return; }
    size = min( size, 0.3 );
    vec3 r = at( vUv + vec2( px.x, 0 ) ) - p, l = p - at( vUv - vec2( px.x, 0 ) ), u = at( vUv + vec2( 0, px.y ) ) - p, b = p - at( vUv - vec2( 0, px.y ) );
    vec3 n = normalize( cross( abs( r.z ) < abs( l.z ) ? r : l, abs( u.z ) < abs( b.z ) ? u : b ) );
    float spin = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    float sum = 0.0, rr = radius * radius;
    for ( int i = 0; i < N; i ++ ) {
      float a = ( float( i ) + 0.5 ) / float( N ), t = a * 31.4159 + spin;
      vec3 v = at( vUv + a * size * 0.5 * vec2( cos( t ) * px.x / px.y, sin( t ) ) ) - p;
      float vv = dot( v, v ), f = max( rr - vv, 0.0 );
      sum += f * f * f * max( ( dot( v, n ) + p.z * 0.0015 - radius * 0.01 ) / ( vv + 0.0002 * rr ), 0.0 );
    }
    gl_FragColor = vec4( max( 0.0, 1.0 - sum * 5.0 * radius / ( rr * rr * rr * float( N ) ) ), - p.z, 0.0, 1.0 );
  }`;
const BLUR = /* glsl */ `
  uniform sampler2D tAo; uniform vec2 dir; varying vec2 vUv;
  void main() {
    vec2 c = texture2D( tAo, vUv ).xy;
    float sum = c.x * 0.2, w = 0.2;
    for ( int i = 1; i <= 4; i ++ ) for ( int s = - 1; s <= 1; s += 2 ) {
      vec2 q = texture2D( tAo, vUv + dir * float( i * s ) ).xy;
      float k = ( 0.2 - 0.035 * float( i ) ) * max( 0.0, 1.0 - abs( q.y - c.y ) / ( 0.02 * c.y ) );
      sum += q.x * k; w += k;
    }
    gl_FragColor = vec4( sum / w, c.y, 0.0, 1.0 );
  }`;
// Pendar: gambar terang dikecilkan bertahap lalu dibesarkan lagi, jadi menyebar halus tanpa tepi.
const DOWN = /* glsl */ `
  uniform sampler2D tMap; uniform vec2 px; uniform float knee; varying vec2 vUv;
  vec3 pick( vec2 o ) { vec3 c = texture2D( tMap, vUv + o * px ).rgb; c = min( max( c, vec3( 0.0 ) ), vec3( 24.0 ) ); return any( isnan( c ) ) ? vec3( 0.0 ) : c; }
  void main() {
    vec3 c = 0.25 * ( pick( vec2( - 1, - 1 ) ) + pick( vec2( 1, - 1 ) ) + pick( vec2( - 1, 1 ) ) + pick( vec2( 1, 1 ) ) );
    float l = max( c.r, max( c.g, c.b ) );
    if ( knee > 0.0 ) c *= max( l - knee, 0.0 ) / max( l, 1e-4 );
    gl_FragColor = vec4( c, 1.0 );
  }`;
const UP = /* glsl */ `
  uniform sampler2D tMap; uniform vec2 px; varying vec2 vUv;
  void main() {
    vec3 c = texture2D( tMap, vUv ).rgb * 4.0;
    c += 2.0 * ( texture2D( tMap, vUv + vec2( px.x, 0 ) ).rgb + texture2D( tMap, vUv - vec2( px.x, 0 ) ).rgb + texture2D( tMap, vUv + vec2( 0, px.y ) ).rgb + texture2D( tMap, vUv - vec2( 0, px.y ) ).rgb );
    c += texture2D( tMap, vUv + px ).rgb + texture2D( tMap, vUv - px ).rgb + texture2D( tMap, vUv + vec2( px.x, - px.y ) ).rgb + texture2D( tMap, vUv + vec2( - px.x, px.y ) ).rgb;
    gl_FragColor = vec4( c / 16.0, 1.0 );
  }`;
const FINAL = /* glsl */ `
  uniform sampler2D tScene; uniform sampler2D tDepth; uniform sampler2D tAo; uniform sampler2D tBloom;
  uniform mat4 inv; uniform vec2 aoSize; uniform float bloom; uniform float edge;
  varying vec2 vUv;
  // Bayangan kontak setengah ukuran diperbesar tanpa bocor melewati tepi benda.
  float shade( float z ) {
    vec2 p = vUv * aoSize - 0.5, f = fract( p );
    ivec2 i = ivec2( floor( p ) ), top = ivec2( aoSize ) - 1;
    float sum = 0.0, w = 0.0;
    for ( int k = 0; k < 4; k ++ ) {
      ivec2 o = ivec2( k & 1, k >> 1 );
      vec2 q = texelFetch( tAo, clamp( i + o, ivec2( 0 ), top ), 0 ).xy;
      float g = ( o.x == 1 ? f.x : 1.0 - f.x ) * ( o.y == 1 ? f.y : 1.0 - f.y ) / ( 0.001 + abs( q.y - z ) / z );
      sum += q.x * g; w += g;
    }
    return sum / max( w, 1e-5 );
  }
  void main() {
    vec4 c = texture2D( tScene, vUv );
    float d = texture2D( tDepth, vUv ).x;
    vec4 p = inv * vec4( vec3( vUv, d ) * 2.0 - 1.0, 1.0 );
    vec3 col = c.a > 0.0 ? max( c.rgb / c.a, vec3( 0.0 ) ) : vec3( 0.0 );
    if ( d < 1.0 ) {
      // Bidang yang sudah terang oleh matahari tidak ikut digelapkan.
      float ao = mix( shade( - p.z / p.w ), 1.0, smoothstep( 0.8, 3.0, dot( col, vec3( 0.2126, 0.7152, 0.0722 ) ) ) );
      col *= mix( vec3( ao ), vec3( 1.0 ), 0.25 * col * ( 1.0 - ao ) );
    }
    col += texture2D( tBloom, vUv ).rgb * bloom;
    vec2 m = vUv - 0.5;
    col *= 1.0 - edge * smoothstep( 0.18, 0.62, dot( m, m ) * 1.4 );
    gl_FragColor = vec4( col, 1.0 );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    float grain = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5;
    gl_FragColor = vec4( ( gl_FragColor.rgb + grain / 255.0 ) * c.a, c.a );
    gl_FragDepth = d;
  }`;

type Ctx = { renderer: THREE.WebGLRenderer; scene: THREE.Scene; overlay: THREE.Scene; camera: THREE.PerspectiveCamera };
export type Post = {
  render(): void;
  /** Menyamakan ukuran dengan kanvas. */
  resize(): void;
  /** `radius` = jangkauan bayangan kontak dalam satuan model, `edge` = penggelapan tepi gambar (0 = tidak ada). */
  set(radius: number, edge: number): void;
  dispose(): void;
};

/** null = peramban ini tidak bisa menggambar ke gambar bernilai cahaya asli. */
export function createPost({ renderer, scene, overlay, camera }: Ctx): Post | null {
  if (!renderer.extensions.has("EXT_color_buffer_float") && !renderer.extensions.has("EXT_color_buffer_half_float")) return null;
  const half = { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false };
  const depth = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  const main = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: depth });
  const ao = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { ...half, format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }));
  const glow = Array.from({ length: 6 }, () => new THREE.WebGLRenderTarget(1, 1, half));
  const inv = { value: camera.projectionMatrixInverse }, tDepth = { value: depth };
  const aoMat = pass(AO, { tDepth, inv, px: { value: new THREE.Vector2() }, radius: { value: 0.35 }, reach: { value: 1 } });
  const blurMat = pass(BLUR, { tAo: { value: null }, dir: { value: new THREE.Vector2() } });
  const downMat = pass(DOWN, { tMap: { value: null }, px: { value: new THREE.Vector2() }, knee: { value: 0 } });
  const upMat = pass(UP, { tMap: { value: null }, px: { value: new THREE.Vector2() } }, { blending: THREE.AdditiveBlending });
  const endMat = pass(FINAL, {
    tScene: { value: main.texture }, tDepth, tAo: { value: ao[0].texture }, tBloom: { value: glow[0].texture }, inv,
    aoSize: { value: new THREE.Vector2(1, 1) }, bloom: { value: 0.05 }, edge: { value: 0 },
  }, { depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth, toneMapped: true });
  const quad = new FullScreenQuad();
  const size = new THREE.Vector2();
  const run = (mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) => {
    quad.material = mat;
    renderer.setRenderTarget(to);
    quad.render(renderer);
  };
  const resize = () => {
    renderer.getDrawingBufferSize(size);
    if (main.width === size.x && main.height === size.y) return;
    main.setSize(size.x, size.y);
    let w = Math.max(1, size.x >> 1), h = Math.max(1, size.y >> 1);
    for (const t of ao) t.setSize(w, h);
    endMat.uniforms.aoSize.value.set(w, h);
    for (const t of glow) { t.setSize(w, h); w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); }
  };
  return {
    resize,
    set(radius, edge) { aoMat.uniforms.radius.value = radius; endMat.uniforms.edge.value = edge; },
    render() {
      resize();
      renderer.setRenderTarget(main);
      renderer.render(scene, camera);
      const auto = renderer.autoClear, planes = renderer.clippingPlanes;
      renderer.autoClear = false;
      aoMat.uniforms.px.value.set(1 / main.width, 1 / main.height);
      aoMat.uniforms.reach.value = aoMat.uniforms.radius.value * camera.projectionMatrix.elements[5];
      run(aoMat, ao[0]);
      for (const i of [0, 1]) {
        blurMat.uniforms.tAo.value = ao[i].texture;
        blurMat.uniforms.dir.value.set(i ? 0 : 1 / ao[0].width, i ? 1 / ao[0].height : 0);
        run(blurMat, ao[1 - i]);
      }
      for (let i = 0; i < glow.length; i++) {
        const from = i ? glow[i - 1] : main;
        downMat.uniforms.tMap.value = from.texture;
        downMat.uniforms.px.value.set(0.5 / from.width, 0.5 / from.height);
        downMat.uniforms.knee.value = i ? 0 : 1.6 / renderer.toneMappingExposure;
        run(downMat, glow[i]);
      }
      for (let i = glow.length - 1; i > 0; i--) {
        upMat.uniforms.tMap.value = glow[i].texture;
        upMat.uniforms.px.value.set(1 / glow[i].width, 1 / glow[i].height);
        run(upMat, glow[i - 1]);
      }
      run(endMat, null);
      // Garis pilihan dan tulisan ukuran digambar terakhir, supaya warnanya tidak ikut diolah.
      renderer.clippingPlanes = planes;
      renderer.render(overlay, camera);
      renderer.autoClear = auto;
    },
    dispose() {
      for (const t of [main, ...ao, ...glow]) t.dispose();
      depth.dispose();
      for (const mat of [aoMat, blurMat, downMat, upMat, endMat]) mat.dispose();
      quad.dispose();
    },
  };
}

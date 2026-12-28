import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { applyBaked, lightReader, readBaked } from "../lib/ui/bakedLight3d.ts";

const extras = { cahaya: { v: 1, skala: 4, matahari: [0.5, 0.6, 0.6], warna: [1, 0.86, 0.68], kuat: 4.2, pajanan: 1.1 } };

test("keterangan cahaya tertanam dibaca, yang rusak atau tidak ada diabaikan", () => {
  const b = readBaked(extras);
  assert.ok(b);
  assert.equal(b.scale, 4);
  assert.ok(Math.abs(b.sunDir.length() - 1) < 1e-9);
  for (const bad of [null, undefined, {}, { cahaya: "x" }, { cahaya: { ...extras.cahaya, v: 2 } }, { cahaya: { ...extras.cahaya, skala: NaN } },
    { cahaya: { ...extras.cahaya, skala: "4" } }, { cahaya: { ...extras.cahaya, matahari: [0, -1, 0] } }, { cahaya: { ...extras.cahaya, warna: [1, 1] } }]) {
    assert.equal(readBaked(bad), null);
  }
});

const quad = () => {
  const g = new THREE.PlaneGeometry(1, 1);
  g.setAttribute("uv1", g.attributes.uv.clone());
  return g;
};

test("model tanpa cahaya tertanam tidak diubah", () => {
  const mat = new THREE.MeshStandardMaterial({ aoMap: new THREE.Texture() });
  mat.userData.cahaya = "peta";
  const root = new THREE.Group().add(new THREE.Mesh(quad(), mat));
  assert.equal(applyBaked(root), null);
  assert.ok(mat.aoMap);
  assert.equal(mat.lightMap, null);
});

test("peta cahaya dipindah dari slot occlusion dan terang per titik terbaca", () => {
  const map = new THREE.MeshStandardMaterial({ aoMap: new THREE.Texture() }), dot = new THREE.MeshStandardMaterial(), glass = new THREE.MeshStandardMaterial();
  map.userData.cahaya = "peta";
  dot.userData.cahaya = "titik";
  const g = quad();
  g.setAttribute("_light", new THREE.BufferAttribute(new Uint8Array(16).fill(128), 4, true));
  const mesh = new THREE.Mesh(g, dot);
  const root = new THREE.Group().add(new THREE.Mesh(quad(), map), mesh, new THREE.Mesh(quad(), glass));
  root.userData = extras;
  assert.equal(applyBaked(root)?.scale, 4);
  assert.ok(map.lightMap && !map.aoMap);
  assert.equal(map.lightMap.colorSpace, THREE.SRGBColorSpace);
  // Potongan shader Three.js yang diganti harus masih ada di versi yang terpasang.
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  dot.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
  assert.match(shader.vertexShader, /vBaked = _light/);
  assert.match(shader.fragmentShader, /irradiance \+= bakedIrradiance/);
  for (const part of ["lights_fragment_maps", "envmap_physical_pars_fragment", "uv_pars_fragment", "color_pars_fragment", "normal_pars_fragment"]) {
    assert.ok(!shader.fragmentShader.includes(`#include <${part}>`), part);
  }
  for (const part of ["uv_pars_vertex", "color_pars_vertex", "normal_pars_vertex"]) assert.ok(!shader.vertexShader.includes(`#include <${part}>`), part);
  assert.match(shader.fragmentShader, /cross\( dFdx\( vViewPosition \)/);
  assert.match(shader.vertexShader, /centroid varying vec3 vNormal/);
  assert.match(shader.fragmentShader, /centroid varying vec3 vNormal/);
  const v = lightReader(4)({ object: mesh, face: { a: 0, b: 1, c: 2 } } as unknown as THREE.Intersection);
  assert.ok(v !== null && Math.abs(v - (128 / 255) ** 2 * 4) < 1e-6);
});

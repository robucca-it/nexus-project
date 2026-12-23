import test from "node:test";
import assert from "node:assert/strict";
import { accepts, routeDrop } from "../lib/ui/dropRules.ts";

const f = (name: string, type = "") => ({ name, type });

test("file yang dilepas dicocokkan dengan accept seperti tombol pilih file", () => {
  assert.ok(accepts("", f("apa.saja")));
  assert.ok(accepts("image/jpeg, image/png", f("a.PNG", "image/png")));
  assert.ok(accepts("image/*", f("a.gif", "image/gif")));
  assert.ok(!accepts("image/*", f("a.pdf", "application/pdf")));
  assert.ok(accepts(".glb,model/gltf-binary", f("Rumah.GLB")), "jenis .glb biasanya kosong di browser");
  assert.ok(accepts("image/heic", f("IMG_1.HEIC")), "HEIC tanpa jenis di Windows");
  assert.ok(!accepts("image/jpeg", f("tanpa-jenis")));
});

test("file diarahkan ke input yang menerimanya", () => {
  const glb = { accept: ".glb", multiple: true }, img = { accept: "image/jpeg", multiple: false };
  const a = f("a.jpg", "image/jpeg"), b = f("b.jpg", "image/jpeg"), m = f("m.glb"), x = f("x.zip", "application/zip");
  assert.deepEqual(routeDrop([glb, img], [a]), { input: img, files: [a], skipped: [] });
  assert.deepEqual(routeDrop([glb, img], [m, x]), { input: glb, files: [m], skipped: [x] });
  assert.deepEqual(routeDrop([img], [a, b]), { input: img, files: [a], skipped: [b] }, "input tunggal hanya mengambil satu");
  assert.equal(routeDrop([glb, img], [x]), null);
});

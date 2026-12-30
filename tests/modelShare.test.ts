import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import { createModelShare, findSharedModel, modelShare, revokeModelShare } from "../lib/modelShare.ts";

function seed() {
  const db = openDb(":memory:");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi Senja')").run().lastInsertRowid);
  const p1 = createProject(db, { agency: "WPB", clientId: c, title: "Kafe Baru", kind: "proyek", year: 2026 }).id;
  const p2 = createProject(db, { agency: "WPB", clientId: c, title: "Taman Bermain", kind: "proyek", year: 2026 }).id;
  const file = (projectId: number, name: string, status = "ready") =>
    Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, status) VALUES (?,?,?,?,?,?)").run(projectId, name, `k/${projectId}/${name}`, "model/gltf-binary", 10, status).lastInsertRowid);
  return { db, p1, p2, file };
}
const t0 = new Date("2026-12-30T03:00:00Z");

test("link klien model: 14 hari, satu per model, hanya model itu yang terbuka", () => {
  const { db, p1, p2, file } = seed();
  const a = file(p1, "kafe_lantai-1.GLB"), b = file(p1, "kafe_lantai-2.glb");
  const s = createModelShare(db, p1, a, t0);
  assert.ok(s.ok);
  assert.equal(modelShare(db, a, t0)?.token, s.token);
  assert.equal(modelShare(db, b, t0), null, "model lain di proyek yang sama tidak ikut dibagikan");
  assert.deepEqual(findSharedModel(db, s.token, t0), { file_id: a, object_key: `k/${p1}/kafe_lantai-1.GLB`, size_bytes: 10, title: "kafe lantai 1" });
  for (const bad of ["", "x", `${s.token}x`, null, 42]) assert.equal(findSharedModel(db, bad, t0), null);

  assert.ok(findSharedModel(db, s.token, new Date("2027-01-13T02:59:59Z")));
  assert.equal(findSharedModel(db, s.token, new Date("2027-01-13T03:00:00Z")), null, "kedaluwarsa tepat 14 hari");
  assert.equal(modelShare(db, a, new Date("2027-01-13T03:00:00Z")), null);

  const s2 = createModelShare(db, p1, a, t0);
  assert.ok(s2.ok && s2.token !== s.token);
  assert.equal(findSharedModel(db, s.token, t0), null, "link baru mematikan link lama");
  assert.equal(revokeModelShare(db, p2, a), false, "lewat proyek lain ditolak");
  assert.ok(findSharedModel(db, s2.token, t0));
  assert.equal(revokeModelShare(db, p1, a), true);
  assert.equal(findSharedModel(db, s2.token, t0), null);
});

test("link klien model: hanya GLB siap pakai milik proyek itu, dan mati bersama filenya", () => {
  const { db, p1, p2, file } = seed();
  const a = file(p1, "kafe.glb");
  for (const [project, id] of [[p2, a], [p1, file(p1, "kontrak.pdf")], [p1, file(p1, "belum.glb", "pending")], [p1, 999]]) assert.equal(createModelShare(db, project, id, t0).ok, false);
  const s = createModelShare(db, p1, a, t0);
  assert.ok(s.ok);
  db.prepare("DELETE FROM files WHERE id=?").run(a);
  assert.equal(findSharedModel(db, s.token, t0), null);
  assert.equal(db.prepare("SELECT COUNT(*) FROM model_shares").pluck().get(), 0);
});

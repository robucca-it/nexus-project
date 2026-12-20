import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import { GENERAL_CLIENT_NAME, defaultFeatureProject, ensureGeneralProject, findGeneralProject, switchableProjects } from "../lib/workspace.ts";

test("ruang umum: dibuat sekali per divisi, klien Internal bersama, dibuat ulang bila dihapus", () => {
  const db = openDb(":memory:");
  assert.equal(findGeneralProject(db, "WPB"), null);
  const wpb = ensureGeneralProject(db, "WPB");
  assert.equal(ensureGeneralProject(db, "WPB"), wpb, "tidak dobel");
  const nrt = ensureGeneralProject(db, "NRT");
  assert.notEqual(nrt, wpb);
  const rows = db.prepare("SELECT p.agency, p.title, p.status, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id ORDER BY p.id").all();
  assert.deepEqual(rows, [
    { agency: "WPB", title: "Umum WP Build", status: "berjalan", client: GENERAL_CLIENT_NAME },
    { agency: "NRT", title: "Umum Studio Narta", status: "berjalan", client: GENERAL_CLIENT_NAME },
  ]);
  assert.equal(db.prepare("SELECT COUNT(*) FROM clients").pluck().get(), 1);
  db.prepare("DELETE FROM projects WHERE id=?").run(wpb);
  assert.equal(findGeneralProject(db, "WPB"), null);
  const again = ensureGeneralProject(db, "WPB");
  assert.notEqual(again, wpb);
});

test("proyek bawaan menu fitur: proyek berjalan terbaru, ruang umum hanya bila tidak ada", () => {
  const db = openDb(":memory:");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Klien')").run().lastInsertRowid);
  // Divisi tanpa proyek: ruang umum dibuat.
  const g = defaultFeatureProject(db, "WPB");
  assert.equal(g, findGeneralProject(db, "WPB"));
  const a = createProject(db, { agency: "WPB", clientId: c, title: "A", kind: "proyek", year: 2026 });
  const b = createProject(db, { agency: "WPB", clientId: c, title: "B", kind: "proyek", year: 2026 });
  createProject(db, { agency: "NRT", clientId: c, title: "Lain divisi", kind: "proyek", year: 2026 });
  assert.equal(defaultFeatureProject(db, "WPB"), b.id);
  db.prepare("UPDATE projects SET status='selesai' WHERE id=?").run(b.id);
  assert.equal(defaultFeatureProject(db, "WPB"), a.id);
  db.prepare("UPDATE projects SET status='batal' WHERE id=?").run(a.id);
  assert.equal(defaultFeatureProject(db, "WPB"), g, "semua selesai/batal: ruang umum");
  const list = switchableProjects(db, "WPB");
  assert.equal(list[0].id, g);
  assert.ok(list[0].general);
  assert.ok(list.every((p) => p.title !== "Lain divisi"), "proyek divisi lain tidak tampil");
});

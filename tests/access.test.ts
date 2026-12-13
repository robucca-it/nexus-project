import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import { canAccess, canTouch, scopeOf } from "../lib/access.ts";

test("akses divisi: staf hanya divisinya, ALL melihat keduanya, lead belum dipilah terlihat semua", () => {
  const nrt = { agency: "NRT" as const };
  const wpb = { agency: "WPB" as const };
  const all = { agency: "ALL" as const };
  assert.equal(scopeOf(nrt), "NRT");
  assert.equal(scopeOf(all), null);
  assert.ok(canAccess(nrt, "NRT"));
  assert.ok(!canAccess(nrt, "WPB"));
  assert.ok(canAccess(all, "WPB"));
  assert.ok(!canAccess(nrt, null), "data tanpa agency hanya sah untuk lead");
  assert.ok(canAccess(nrt, null, true));

  const db = openDb(":memory:");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Klien')").run().lastInsertRowid);
  const pn = createProject(db, { agency: "NRT", clientId: c, title: "SMM", kind: "retainer", year: 2026 });
  const pw = createProject(db, { agency: "WPB", clientId: c, title: "Desain", kind: "proyek", year: 2026 });
  const task = Number(db.prepare("INSERT INTO tasks (project_id, title) VALUES (?, 'x')").run(pw.id).lastInsertRowid);
  const content = Number(
    db.prepare("INSERT INTO content_items (project_id, publish_date, platform, idea) VALUES (?, '2026-12-01', 'TikTok', 'x')").run(pn.id).lastInsertRowid,
  );
  const report = Number(db.prepare("INSERT INTO reports (project_id, period, body) VALUES (?, '2026-12', 'x')").run(pw.id).lastInsertRowid);
  const link = Number(
    db.prepare("INSERT INTO review_links (project_id, month, token, expires_at) VALUES (?, '2026-12', 'tok', '2030-01-01')").run(pn.id).lastInsertRowid,
  );
  const leadNone = Number(db.prepare("INSERT INTO leads (client_name) VALUES ('a')").run().lastInsertRowid);
  const leadWpb = Number(db.prepare("INSERT INTO leads (client_name, agency) VALUES ('b', 'WPB')").run().lastInsertRowid);

  assert.ok(canTouch(db, nrt, "project", pn.id));
  assert.ok(!canTouch(db, nrt, "project", pw.id));
  assert.ok(!canTouch(db, nrt, "task", task));
  assert.ok(canTouch(db, wpb, "task", task));
  assert.ok(!canTouch(db, wpb, "content", content));
  assert.ok(!canTouch(db, wpb, "review_link", link));
  assert.ok(!canTouch(db, nrt, "report", report));
  assert.ok(canTouch(db, nrt, "lead", leadNone));
  assert.ok(!canTouch(db, nrt, "lead", leadWpb));
  for (const kind of ["project", "task", "content", "review_link", "report", "lead"] as const) {
    assert.ok(canTouch(db, all, kind, kind === "lead" ? leadWpb : kind === "task" ? task : kind === "content" ? content : kind === "review_link" ? link : kind === "report" ? report : pw.id));
    assert.ok(!canTouch(db, all, kind, 99999), "baris yang tidak ada ditolak");
    assert.ok(!canTouch(db, all, kind, null));
  }
});

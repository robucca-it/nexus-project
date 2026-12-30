import { test } from "node:test";
import assert from "./assertId.ts";
import { openDb, createProject } from "../lib/db.ts";
import { renameProjectClient } from "../lib/clients.ts";
import { ensureGeneralProject } from "../lib/workspace.ts";

test("nama klien: berubah di semua proyeknya, tidak bentrok, dan terjaga antardivisi", () => {
  const db = openDb(":memory:");
  const add = (n: string) => Number(db.prepare("INSERT INTO clients (name) VALUES (?)").run(n).lastInsertRowid);
  const nameOf = (id: number) => db.prepare("SELECT name FROM clients WHERE id=?").pluck().get(id);
  const nrt = { agency: "NRT" } as const, wpb = { agency: "WPB" } as const, all = { agency: "ALL" } as const;
  const a = add("Robuca"), b = add("Kedai Lain");
  const p1 = createProject(db, { agency: "NRT", clientId: a, title: "SMM", kind: "retainer", year: 2026 }).id;
  createProject(db, { agency: "NRT", clientId: a, title: "Foto", kind: "proyek", year: 2026 });

  assert.deepEqual(renameProjectClient(db, nrt, p1, "Robuca"), { ok: true, projects: 0 });
  assert.deepEqual(renameProjectClient(db, nrt, p1, "  Robucca   Coffee "), { ok: true, projects: 2 });
  assert.equal(nameOf(a), "Robucca Coffee");
  assert.ok(renameProjectClient(db, nrt, p1, "ROBUCCA Coffee").ok); // hanya huruf besar kecil

  for (const bad of ["", "   ", null, "kedai lain", "x".repeat(201)]) assert.equal(renameProjectClient(db, nrt, p1, bad).ok, false);
  assert.equal(renameProjectClient(db, wpb, p1, "Curian").ok, false);
  assert.equal(nameOf(a), "ROBUCCA Coffee");
  assert.equal(nameOf(b), "Kedai Lain");

  // Dipakai dua divisi: hanya super admin.
  createProject(db, { agency: "WPB", clientId: a, title: "Kafe", kind: "proyek", year: 2026 });
  assert.equal(renameProjectClient(db, nrt, p1, "Robucca").ok, false);
  assert.deepEqual(renameProjectClient(db, all, p1, "Robucca"), { ok: true, projects: 3 });

  // Klien ruang umum dikenali dari namanya di beberapa tempat, jadi tetap.
  assert.equal(renameProjectClient(db, all, ensureGeneralProject(db, "NRT"), "Bebas").ok, false);
});

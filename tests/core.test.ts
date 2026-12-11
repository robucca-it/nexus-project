import { test } from "node:test";
import assert from "node:assert/strict";
import { formatProjectCode, nextSeq, parseProjectCode } from "../lib/codes.ts";
import { hashPassword, signSession, verifyPassword, verifySession } from "../lib/password.ts";
import { addDays, dateInMonth, isIsoDate, todayWIB } from "../lib/util.ts";
import { openDb, createProject } from "../lib/db.ts";

test("kode proyek: format dan urutan per agency per tahun", () => {
  assert.equal(formatProjectCode("NRT", 2026, 7), "NRT-2026-007");
  assert.equal(formatProjectCode("WPB", 2026, 1234), "WPB-2026-1234");
  assert.deepEqual(parseProjectCode("WPB-2025-012"), { agency: "WPB", year: 2025, seq: 12 });
  assert.equal(parseProjectCode("XYZ-2025-001"), null);
  const codes = ["NRT-2026-001", "NRT-2026-009", "NRT-2025-050", "WPB-2026-020"];
  assert.equal(nextSeq(codes, "NRT", 2026), 10);
  assert.equal(nextSeq(codes, "WPB", 2026), 21);
  assert.equal(nextSeq(codes, "WPB", 2027), 1);
  assert.throws(() => formatProjectCode("NRT", 2026, 0));
});

test("createProject: nomor urut terpisah per agency, tidak bentrok", () => {
  const db = openDb(":memory:");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopituju')").run().lastInsertRowid);
  const a = createProject(db, { agency: "NRT", clientId: c, title: "SMM", kind: "retainer", year: 2026 });
  const b = createProject(db, { agency: "NRT", clientId: c, title: "Foto", kind: "proyek", year: 2026 });
  const w = createProject(db, { agency: "WPB", clientId: c, title: "Desain kedai", kind: "proyek", year: 2026 });
  assert.deepEqual([a.code, b.code, w.code], ["NRT-2026-001", "NRT-2026-002", "WPB-2026-001"]);
  assert.throws(() => db.prepare("INSERT INTO projects (code, agency, client_id, title, kind) VALUES ('NRT-2026-001','NRT',?,'x','proyek')").run(c));
});

test("password dan sesi", () => {
  const h = hashPassword("rahasia-panjang");
  assert.ok(verifyPassword("rahasia-panjang", h));
  assert.ok(!verifyPassword("salah-password", h));
  assert.throws(() => hashPassword("pendek"));
  const secret = "x".repeat(32);
  const now = 1_800_000_000_000;
  const tok = signSession(42, 60, secret, now);
  assert.equal(verifySession(tok, secret, now), 42);
  assert.equal(verifySession(tok, secret, now + 61_000), null, "kedaluwarsa");
  assert.equal(verifySession(tok, "y".repeat(32), now), null, "secret lain");
  assert.equal(verifySession(tok.replace(/^42/, "43"), secret, now), null, "dimanipulasi");
});

test("tanggal", () => {
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
  assert.equal(dateInMonth("2026-02", 31), "2026-02-28");
  assert.equal(dateInMonth("2026-02", 0), "2026-02-01");
  assert.ok(isIsoDate("2026-12-11"));
  assert.ok(!isIsoDate("2026-02-30"));
  assert.equal(todayWIB(new Date("2026-12-10T18:30:00Z")), "2026-12-11");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { formatProjectCode, nextSeq, parseProjectCode } from "../lib/codes.ts";
import { addDays, dateInMonth, isIsoDate, todayWIB } from "../lib/util.ts";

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

test("tanggal", () => {
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
  assert.equal(dateInMonth("2026-02", 31), "2026-02-28");
  assert.equal(dateInMonth("2026-02", 0), "2026-02-01");
  assert.ok(isIsoDate("2026-12-11"));
  assert.ok(!isIsoDate("2026-02-30"));
  assert.equal(todayWIB(new Date("2026-12-10T18:30:00Z")), "2026-12-11");
});

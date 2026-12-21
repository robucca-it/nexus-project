import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, type DB } from "../lib/db.ts";
import { DEFAULT_BUDGET_USD, budgetState, estimateUsd, fmtUsd, getBudget, monthUsage, recentErrors, setBudget } from "../lib/aiUsage.ts";

function seed(): { db: DB; ana: number; budi: number } {
  const db = openDb(":memory:");
  const user = (name: string) =>
    Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', 'NRT', 'staff')").run(name, `${name}@test.id`).lastInsertRowid);
  return { db, ana: user("Ana"), budi: user("Budi") };
}

/** Catat satu panggilan AI pada waktu UTC tertentu. */
function log(db: DB, at: string, o: { feature?: string; user?: number | null; model?: string | null; input?: number | null; output?: number | null; ok?: 0 | 1; error?: string | null }) {
  db.prepare("INSERT INTO ai_logs (feature, user_id, model, input_tokens, output_tokens, ok, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    o.feature ?? "lead_extract", o.user ?? null, o.model === undefined ? "claude-opus-5-5" : o.model, o.input ?? null, o.output ?? null, o.ok ?? 1, o.error ?? null, at,
  );
}

test("estimateUsd: harga per model, akhiran versi, dan model tak dikenal", () => {
  assert.equal(estimateUsd("claude-opus-5-5", 1_000_000, 1_000_000), 24);
  // "claude-opus-5-5" tidak boleh terbaca sebagai "claude-opus-5" (5 + 25).
  assert.equal(estimateUsd("claude-opus-5", 1_000_000, 1_000_000), 30);
  assert.equal(estimateUsd("claude-opus-5-5-20260401", 500_000, 0), 2);
  assert.equal(estimateUsd("claude-haiku-5-5", 1_000_000, 1_000_000), 0.6);
  // Tak dikenal atau kosong: dihitung dengan harga termahal, bukan nol.
  assert.equal(estimateUsd("model-baru", 1_000_000, 1_000_000), 60);
  assert.equal(estimateUsd(null, 1_000_000, 0), 10);
  assert.equal(estimateUsd("claude-opus-5-5", 0, 0), 0);
});

test("pagu: bawaan, simpan, dan validasi", () => {
  const { db, ana } = seed();
  assert.equal(getBudget(db), DEFAULT_BUDGET_USD);
  assert.deepEqual(setBudget(db, "75", ana), { ok: true });
  assert.equal(getBudget(db), 75);
  assert.deepEqual(setBudget(db, " 12,5 ", ana), { ok: true });
  assert.equal(getBudget(db), 12.5);
  assert.equal(db.prepare("SELECT COUNT(*) FROM settings").pluck().get(), 1);
  // Pagu diisi dalam Rupiah lalu diubah ke USD 6 desimal (lib/money.ts rupiahToUsdInput).
  assert.deepEqual(setBudget(db, "27.144408", ana), { ok: true });
  assert.equal(getBudget(db), 27.144408);
  assert.deepEqual(setBudget(db, "12.5", ana), { ok: true });
  for (const bad of ["0", "0.5", "-5", "10001", "abc", "1e3", "12.1234567", "", null, undefined, 20]) {
    assert.equal(setBudget(db, bad, ana).ok, false, `harus ditolak: ${String(bad)}`);
  }
  assert.equal(getBudget(db), 12.5);
  // Nilai rusak di tabel (mis. diubah tangan) jatuh ke bawaan, tidak mematikan AI.
  db.prepare("UPDATE settings SET value='rusak'").run();
  assert.equal(getBudget(db), DEFAULT_BUDGET_USD);
});

test("monthUsage: batas bulan mengikuti WIB, rincian per fitur dan per orang", () => {
  const { db, ana, budi } = seed();
  // 30 Nov 16:59 UTC = 30 Nov 23:59 WIB (November); 30 Nov 17:00 UTC = 1 Des 00:00 WIB (Desember).
  log(db, "2026-11-30 16:59:59", { user: ana, input: 1_000_000, output: 0 });
  log(db, "2026-11-30 17:00:00", { user: ana, input: 1_000_000, output: 100_000 });
  log(db, "2026-12-14 03:00:00", { user: budi, feature: "task_plan", input: 500_000, output: 50_000 });
  log(db, "2026-12-14 04:00:00", { user: budi, feature: "task_plan", ok: 0, error: "Layanan AI error (500)." });
  log(db, "2026-12-15 04:00:00", { user: null, feature: "task_plan", model: "claude-opus-4-8", input: 100_000, output: 0 });
  // 31 Des 17:00 UTC = 1 Jan WIB: bukan Desember.
  log(db, "2026-12-31 17:00:00", { user: ana, input: 9_000_000, output: 0 });

  const nov = monthUsage(db, "2026-11");
  assert.equal(nov.calls, 1);
  assert.equal(nov.usd, 4);

  const dec = monthUsage(db, "2026-12");
  assert.equal(dec.calls, 4);
  assert.equal(dec.failed, 1);
  assert.equal(dec.usd, 6 + 3 + 0.5);
  assert.deepEqual(dec.byFeature.map((r) => [r.key, r.calls, r.failed, r.input, r.output, r.usd]), [
    ["lead_extract", 1, 0, 1_000_000, 100_000, 6],
    ["task_plan", 3, 1, 600_000, 50_000, 3.5],
  ]);
  assert.deepEqual(dec.byUser.map((r) => [r.key, r.calls, r.usd]), [["Ana", 1, 6], ["Budi", 2, 3], ["Akun terhapus", 1, 0.5]]);

  assert.deepEqual(monthUsage(db, "2025-01"), { month: "2025-01", calls: 0, failed: 0, usd: 0, byFeature: [], byUser: [] });
});

test("budgetState: bulan berjalan WIB, tercapai saat pemakaian menyentuh pagu, kembali normal bulan berikutnya", () => {
  const { db, ana } = seed();
  const now = new Date("2026-12-14T05:00:00Z");
  assert.deepEqual(budgetState(db, now), { month: "2026-12", spentUsd: 0, budgetUsd: DEFAULT_BUDGET_USD, over: false });
  setBudget(db, "10", ana);
  log(db, "2026-12-10 00:00:00", { user: ana, input: 2_000_000, output: 0 }); // 8
  assert.equal(budgetState(db, now).over, false);
  log(db, "2026-12-11 00:00:00", { user: ana, input: 0, output: 100_000 }); // +2 = 10
  const s = budgetState(db, now);
  assert.equal(s.spentUsd, 10);
  assert.equal(s.over, true);
  // Menaikkan pagu membuka lagi.
  setBudget(db, "10.01", ana);
  assert.equal(budgetState(db, now).over, false);
  setBudget(db, "10", ana);
  // 31 Des 17:00 UTC sudah Januari di WIB: hitungan mulai dari nol.
  assert.deepEqual(budgetState(db, new Date("2026-12-31T17:00:00Z")), { month: "2027-01", spentUsd: 0, budgetUsd: 10, over: false });
});

test("recentErrors: hanya kegagalan, terbaru dulu, waktu WIB, dibatasi", () => {
  const { db, ana } = seed();
  log(db, "2026-12-14 16:30:00", { user: ana, ok: 0, error: "pertama" });
  log(db, "2026-12-14 17:30:00", { user: ana });
  log(db, "2026-12-14 18:30:00", { user: null, feature: "task_plan", ok: 0, error: null });
  assert.deepEqual(recentErrors(db), [
    { at: "2026-12-15 01:30", feature: "task_plan", user: null, error: "" },
    { at: "2026-12-14 23:30", feature: "lead_extract", user: "Ana", error: "pertama" },
  ]);
  assert.equal(recentErrors(db, 1).length, 1);
});

test("fmtUsd: dua desimal gaya Indonesia", () => {
  assert.equal(fmtUsd(0), "US$ 0,00");
  assert.equal(fmtUsd(1234.5), "US$ 1.234,50");
});

test("prompt caching: baca cache murah, tulis cache 1,25x, tercatat di pemakaian bulan", () => {
  // Opus 5.5: input US$4, baca cache US$0,20, tulis cache 4 x 1,25 = US$5 per juta token.
  assert.equal(estimateUsd("claude-opus-5-5", 0, 0, 1_000_000, 0), 0.2);
  assert.equal(estimateUsd("claude-opus-5-5", 0, 0, 0, 1_000_000), 5);
  // Model tanpa harga baca cache tercatat: 0,1 x input.
  assert.equal(estimateUsd("claude-opus-4-8", 0, 0, 1_000_000, 0), 0.5);
  // Model tak dikenal tetap memakai harga termahal.
  assert.equal(estimateUsd("model-baru", 0, 0, 1_000_000, 0), 1);

  const { db, ana } = seed();
  db.prepare(
    "INSERT INTO ai_logs (feature, user_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, ok, created_at) VALUES ('assistant_chat', ?, 'claude-opus-5-5', 100000, 0, 1000000, 200000, 1, '2026-12-14 03:00:00')",
  ).run(ana);
  const dec = monthUsage(db, "2026-12");
  // 0,1 jt x 4 + 1 jt x 0,2 + 0,2 jt x 5 = 0,4 + 0,2 + 1 = 1,6
  assert.ok(Math.abs(dec.usd - 1.6) < 1e-9, String(dec.usd));
  assert.equal(dec.byFeature[0].input, 1_300_000, "token masuk = tanpa cache + baca cache + tulis cache");
  assert.equal(dec.byFeature[0].cacheRead, 1_000_000);
});

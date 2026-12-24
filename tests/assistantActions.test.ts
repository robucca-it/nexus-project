import { test } from "node:test";
import { pick } from "../lib/i18n.ts";
import assert from "./assertId.ts";
import { openDb, createProject } from "../lib/db.ts";
import type { Agency } from "../lib/config.ts";
import { startTurn, undoTurn } from "../lib/assistant.ts";
import { MAX_ACTIONS_PER_TURN, cancelAction, chatActions, checkAction, claimAction, createAction, finishAction, getAction } from "../lib/assistantActions.ts";
import { runTool } from "../lib/assistantTools.ts";

function seed() {
  const db = openDb(":memory:");
  const user = (name: string, agency: string) =>
    Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', ?, 'staff')").run(name, `${name}@t.id`, agency).lastInsertRowid);
  const A = { id: user("Ana", "NRT"), name: "Ana", agency: "NRT" as const };
  const W = { id: user("Wawan", "WPB"), name: "Wawan", agency: "WPB" as const };
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi Senja')").run().lastInsertRowid);
  const n1 = createProject(db, { agency: "NRT", clientId: c, title: "SMM Kopi Senja", kind: "retainer", year: 2026 });
  const w1 = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 });
  db.prepare("UPDATE projects SET scope=? WHERE id=?").run("Renovasi kafe dua lantai, fasad baru, dapur terbuka.", w1.id);
  const item = Number(db.prepare("INSERT INTO content_items (project_id, publish_date, platform, idea, status) VALUES (?, '2026-12-20', 'IG Reels', 'Behind the scene roasting', 'revisi')").run(n1.id).lastInsertRowid);
  const turn = (u: { id: number; agency: Agency | "ALL" }, projectId: number, text = "tolong bikin draf") => {
    const t = startTurn(db, { user: u, scope: { kind: "proyek", projectId }, chatId: null, text });
    assert.ok(t.ok);
    return t;
  };
  return { db, A, W, n1, w1, item, turn };
}

test("checkAction: akses divisi, jenis per divisi, isian wajib", () => {
  const { db, A, W, n1, w1, item } = seed();
  assert.match((checkAction(db, A, "rab", w1.id, {}) as { error: string }).error, /tidak ditemukan/, "proyek divisi lain disembunyikan");
  assert.match((checkAction(db, A, "rab", n1.id, {}) as { error: string }).error, /tidak tersedia untuk proyek divisi Studio Narta/);
  assert.match((checkAction(db, A, "hapus_semua", n1.id, {}) as { error: string }).error, /Jenis draf tidak dikenal/);
  assert.match((checkAction(db, A, "tugas", n1.id, {}) as { error: string }).error, /Lingkup pekerjaan proyek .* belum diisi/);
  assert.equal(checkAction(db, W, "rab", w1.id, { brief: "dibuang" }).ok, true);
  assert.deepEqual((checkAction(db, W, "rab", w1.id, { brief: "dibuang" }) as { input: object }).input, {}, "isian yang tidak dipakai dibuang");
  assert.match((checkAction(db, A, "laporan", n1.id, { periode: "2026-13" }) as { error: string }).error, /YYYY-MM/);
  const r = checkAction(db, A, "rencana_konten", n1.id, { bulan: "2027-01", arah: "promo tahun baru", jumlah: 99 });
  assert.ok(r.ok && r.input.jumlah === 31 && r.summary.includes("2027-01"));
  assert.equal(checkAction(db, A, "paket_konten", n1.id, { konten_id: item }).ok, true);
  assert.equal(checkAction(db, A, "paket_konten", n1.id, { konten_id: item + 100 }).ok, false);
  assert.equal(checkAction(db, A, "ringkas_revisi", n1.id, { bulan: "2026-12" }).ok, true);
  assert.match((checkAction(db, A, "ringkas_revisi", n1.id, { bulan: "2026-11" }) as { error: string }).error, /Tidak ada konten berstatus revisi/);
});

test("strategi_konten: brief dari isian atau dari brief tersimpan", () => {
  const { db, A, n1 } = seed();
  assert.equal(checkAction(db, A, "strategi_konten", n1.id, {}).ok, false);
  db.prepare("INSERT INTO content_strategies (project_id, brief, pillars) VALUES (?, ?, '[]')").run(n1.id, "Kedai kopi lokal Malang, target mahasiswa, suasana hangat.");
  const r = checkAction(db, A, "strategi_konten", n1.id, {});
  assert.ok(r.ok && r.input.brief?.startsWith("Kedai kopi") && r.summary.includes("brief tersimpan"));
});

test("createAction: batas kartu per pertanyaan; claim hanya sekali; batal", () => {
  const { db, W, w1, turn } = seed();
  const t = turn(W, w1.id);
  const ids = [];
  for (let i = 0; i < MAX_ACTIONS_PER_TURN; i++) {
    const r = createAction(db, W, { chatId: t.chatId, messageId: t.messageId, projectId: w1.id, kind: "rab", raw: {} });
    assert.ok(r.ok);
    ids.push(r.id);
  }
  assert.equal(createAction(db, W, { chatId: t.chatId, messageId: t.messageId, projectId: w1.id, kind: "rab", raw: {} }).ok, false);
  assert.equal(chatActions(db, t.chatId).length, MAX_ACTIONS_PER_TURN);

  assert.equal(claimAction(db, ids[0], W.id), true);
  assert.equal(claimAction(db, ids[0], W.id), false, "klik ganda tidak menjalankan dua kali");
  assert.equal(cancelAction(db, ids[0]), false, "yang sedang jalan tidak bisa dibatalkan");
  finishAction(db, ids[0], { ok: false, error: "AI error" });
  assert.equal(getAction(db, ids[0])?.status, "gagal");
  assert.equal(claimAction(db, ids[0], W.id), true, "yang gagal boleh dicoba lagi");
  finishAction(db, ids[0], { ok: true, message: "Draf RAB dibuat.", href: `/projects/${w1.id}/anggaran` });
  const done = getAction(db, ids[0]);
  assert.deepEqual([done?.status, done?.href, done?.run_by_name], ["selesai", `/projects/${w1.id}/anggaran`, "Wawan"]);
  assert.equal(claimAction(db, ids[0], W.id), false, "yang selesai tidak dijalankan lagi");

  assert.equal(cancelAction(db, ids[1]), true);
  assert.equal(claimAction(db, ids[1], W.id), false, "yang dibatalkan tidak bisa dijalankan");

  // Kartu macet di "jalan" (server mati) boleh diambil lagi setelah batas waktu.
  assert.equal(claimAction(db, ids[2], W.id), true);
  db.prepare("UPDATE assistant_actions SET started_at=datetime('now','-11 minutes') WHERE id=?").run(ids[2]);
  assert.equal(claimAction(db, ids[2], W.id), true);
});

test("undoTurn menghapus kartu dari giliran yang gagal", () => {
  const { db, W, w1, turn } = seed();
  const t = turn(W, w1.id);
  assert.ok(createAction(db, W, { chatId: t.chatId, messageId: t.messageId, projectId: w1.id, kind: "pembelian", raw: {} }).ok);
  undoTurn(db, t);
  assert.equal(db.prepare("SELECT COUNT(*) FROM assistant_actions").pluck().get(), 0);
});

test("alat siapkan_draf dan daftar_konten", () => {
  const { db, A, W, n1, w1, turn } = seed();
  const t = turn(A, n1.id);
  const chat = { kind: "proyek" as const, chatId: t.chatId, messageId: t.messageId, projectId: n1.id };
  const k = runTool(db, A, chat, "daftar_konten", { bulan: "2026-12" }, "2026-12-17");
  assert.ok(!k.error && k.text.includes("Behind the scene roasting"));
  const ok = runTool(db, A, chat, "siapkan_draf", { jenis: "laporan", periode: "2026-12" }, "2026-12-17");
  assert.equal(ok.error, false);
  assert.match(ok.text, /Kartu/);
  assert.equal(chatActions(db, t.chatId)[0].kind, "laporan");
  // Proyek divisi lain lewat kode: ditolak, tidak ada kartu baru.
  const bad = runTool(db, A, chat, "siapkan_draf", { jenis: "rab", kode_proyek: w1.code }, "2026-12-17");
  assert.equal(bad.error, true);
  assert.equal(chatActions(db, t.chatId).length, 1);
  // Chat umum tanpa kode proyek: minta kode.
  const tw = startTurn(db, { user: W, scope: { kind: "umum" }, chatId: null, text: "rab" });
  assert.ok(tw.ok);
  const none = runTool(db, W, { kind: "umum", chatId: tw.chatId, messageId: tw.messageId, projectId: null }, "siapkan_draf", { jenis: "rab" }, "2026-12-17");
  assert.equal(none.error, true);
  assert.ok(runTool(db, W, { kind: "umum", chatId: tw.chatId, messageId: tw.messageId, projectId: null }, "siapkan_draf", { jenis: "rab", kode_proyek: w1.code }, "2026-12-17").error === false);
});

test("checkAction media: jenis, rasio per jenis, prompt wajib; isian lain dibuang", () => {
  const { db, A, W, n1, w1 } = seed();
  const err = (r: ReturnType<typeof checkAction>) => (r as { error: string }).error;
  const prompt = "Flat lay of a latte on a wooden table, soft morning light";
  assert.match(err(checkAction(db, A, "media", n1.id, { prompt })), /gambar atau video/);
  assert.match(err(checkAction(db, A, "media", n1.id, { media: "gambar", prompt: "kopi" })), /prompt/);
  assert.match(err(checkAction(db, A, "media", n1.id, { media: "gambar", prompt: "x".repeat(1501) })), /maksimal 1500/);
  assert.match(err(checkAction(db, A, "media", n1.id, { media: "video", rasio: "4:5", prompt })), /video yang tersedia: 16:9, 9:16, 1:1/);
  assert.match(err(checkAction(db, A, "media", w1.id, { media: "gambar", prompt })), /tidak ditemukan/, "proyek divisi lain tetap tertutup");
  const g = checkAction(db, A, "media", n1.id, { media: "gambar", rasio: "4:5", prompt: `  ${prompt}\r\n`, brief: "dibuang" });
  assert.ok(g.ok);
  assert.deepEqual(g.input, { media: "gambar", rasio: "4:5", prompt });
  assert.equal(g.summary, "Buat gambar/video: gambar 4:5");
  const v = checkAction(db, W, "media", w1.id, { media: "video", prompt });
  assert.ok(v.ok && v.input.rasio === "9:16" && pick(v.summary, "id").endsWith("video 5 detik 9:16"), "rasio bawaan video vertikal");
});

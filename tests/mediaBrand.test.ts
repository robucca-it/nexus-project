import { test } from "node:test";
import assert from "./assertId.ts";
import { createProject, openDb } from "../lib/db.ts";
import { approveRevision, createBrand, createEntry, setBrandArchived, type Actor } from "../lib/brands.ts";
import { runTool, type ToolChat } from "../lib/assistantTools.ts";
import { startTurn } from "../lib/assistant.ts";
import { brandChoices, brandGate, brandPrompt, imageBrand, mediaBrand, type DirectionAsk } from "../lib/mediaBrand.ts";

function seed() {
  const db = openDb(":memory:");
  const user = (name: string, agency: Actor["agency"], role: Actor["role"]): Actor & { name: string } => ({
    id: Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', ?, ?)").run(name, `${name}@t.id`, agency, role).lastInsertRowid), name, agency, role,
  });
  const nrt = user("nrt", "NRT", "admin"), wpb = user("wpb", "WPB", "admin"), all = user("all", "ALL", "admin");
  const client = Number(db.prepare("INSERT INTO clients (name) VALUES ('PT Klien')").run().lastInsertRowid);
  const brand = (u: Actor, name: string, agency: "NRT" | "WPB", body?: string) => {
    const b = createBrand(db, u, { name, agency, clientId: null });
    assert.ok(b.ok);
    if (body) {
      const e = createEntry(db, u, b.id, "visual_identity", { title: "Warna", body, sourceKind: "manual", sourceRef: null });
      assert.ok(e.ok, JSON.stringify(e));
      assert.ok(approveRevision(db, u, db.prepare("SELECT head_revision_id FROM brand_entries WHERE id=?").pluck().get(e.id) as number).ok);
    }
    return b.id;
  };
  const project = (agency: "NRT" | "WPB", brandId: number | null = null) => {
    const p = createProject(db, { agency, clientId: client, title: `P ${agency}`, kind: "proyek", year: 2026 });
    db.prepare("UPDATE projects SET brand_id=? WHERE id=?").run(brandId, p.id);
    return p;
  };
  const job = (projectId: number, userId: number, brandId: number | null, fileId: number | null = null) =>
    db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, est_usd, brand_id, file_id) VALUES (?, ?, 'image', 'nb3', 'x', 0, ?, ?)").run(projectId, userId, brandId, fileId);
  return { db, nrt, wpb, all, brand, project, job };
}

test("mediaBrand: brand proyek menang, pilihan hanya untuk proyek tanpa brand dan satu divisi", () => {
  const s = seed();
  const rob = s.brand(s.nrt, "Robucca", "NRT", "Hijau #0B3D2E."), lain = s.brand(s.nrt, "Lain", "NRT", "Merah."), kosong = s.brand(s.nrt, "Kosong", "NRT"), bangun = s.brand(s.wpb, "Bangun", "WPB", "Beton.");
  const own = s.project("NRT", rob), none = s.project("NRT");
  assert.equal(mediaBrand(s.db, s.nrt, own.id, lain)?.name, "Robucca");
  assert.match(mediaBrand(s.db, s.nrt, own.id)!.text, /#0B3D2E/);
  assert.equal(mediaBrand(s.db, s.nrt, none.id), null);
  assert.equal(mediaBrand(s.db, s.nrt, none.id, lain)?.brandId, lain);
  assert.equal(mediaBrand(s.db, s.all, none.id, bangun), null, "brand divisi lain ditolak, juga untuk super admin");
  assert.equal(mediaBrand(s.db, s.nrt, none.id, kosong), null, "tanpa kartu resmi tidak dipakai");
  assert.equal(mediaBrand(s.db, s.wpb, own.id), null, "divisi lain tidak bisa membacanya");
  assert.ok(setBrandArchived(s.db, s.nrt, rob, true).ok);
  assert.equal(mediaBrand(s.db, s.nrt, own.id), null);
});

test("brandChoices: hanya brand berisi di divisi proyek, mengingat pilihan terakhir pengguna", () => {
  const s = seed();
  const a = s.brand(s.nrt, "A", "NRT", "Biru."), b = s.brand(s.nrt, "B", "NRT", "Merah.");
  s.brand(s.nrt, "Kosong", "NRT");
  s.brand(s.wpb, "Bangun", "WPB", "Beton.");
  const none = s.project("NRT"), own = s.project("NRT", a);
  assert.deepEqual(brandChoices(s.db, s.all, none.id), { options: [{ id: a, name: "A" }, { id: b, name: "B" }], last: null });
  assert.deepEqual(brandChoices(s.db, s.nrt, own.id), { options: [], last: null });
  assert.deepEqual(brandChoices(s.db, s.wpb, none.id), { options: [], last: null });
  s.job(none.id, s.nrt.id, b);
  assert.equal(brandChoices(s.db, s.nrt, none.id).last, b);
  assert.equal(brandChoices(s.db, s.all, none.id).last, null, "pilihan orang lain tidak ikut");
  s.job(none.id, s.nrt.id, null);
  assert.equal(brandChoices(s.db, s.nrt, none.id).last, null, "Tanpa brand juga diingat");
});

test("imageBrand: ubahan memakai brand gambar asalnya", () => {
  const s = seed();
  const a = s.brand(s.nrt, "A", "NRT", "Biru."), p = s.project("NRT");
  const f = Number(s.db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, status) VALUES (?, 'a.png', 'k', 'image/png', 1, 'ready')").run(p.id).lastInsertRowid);
  assert.equal(imageBrand(s.db, p.id, f), null);
  s.job(p.id, s.nrt.id, a, f);
  assert.equal(imageBrand(s.db, p.id, f), a);
  assert.equal(imageBrand(s.db, p.id + 1, f), null);
});

test("brandPrompt: teks pengguna utuh, arahan di bawahnya, selalu muat di batas", async () => {
  const s = seed();
  const brand = mediaBrand(s.db, s.nrt, s.project("NRT", s.brand(s.nrt, "A", "NRT", "Biru.")).id)!;
  const text = 'Poster promo, tulisan "Beli 1 Gratis 1"';
  let seen: DirectionAsk | null = null;
  const r = await brandPrompt({ kind: "image", text, brand, max: 2000 }, async (d) => { seen = d; return "Use deep green #0B3D2E."; });
  assert.ok(r.ok);
  assert.ok(r.prompt.startsWith(`${text}\n\nBrand direction`));
  assert.ok(r.prompt.endsWith("Use deep green #0B3D2E."));
  assert.equal(seen!.request, text);
  assert.match(seen!.brand, /Biru/);
  assert.deepEqual(await brandPrompt({ kind: "image", text, brand, max: 2000 }, async () => null), { ok: true, prompt: text });

  for (const max of [1024, 2000]) {
    const long = await brandPrompt({ kind: "model", text: "x".repeat(max - 400), brand, max }, async () => "Use deep green. ".repeat(80));
    assert.ok(long.ok && long.prompt.length <= max && long.prompt.endsWith("green."));
    let asked = false;
    const full = await brandPrompt({ kind: "model", text: "x".repeat(max - 50), brand, max }, async () => { asked = true; return "x"; });
    assert.ok(!full.ok && /Persingkat deskripsi/.test(full.error));
    assert.equal(asked, false);
  }
});

test("brandGate dan siapkan_draf media: kartu baru dibuat setelah brand proyek dibaca", () => {
  const s = seed();
  const rob = s.brand(s.nrt, "Robucca", "NRT", "Hijau #0B3D2E."), lain = s.brand(s.nrt, "Lain", "NRT", "Merah.");
  const p = s.project("NRT", rob), none = s.project("NRT");
  const turn = startTurn(s.db, { user: s.nrt, scope: { kind: "umum" }, chatId: null, text: "x" });
  assert.ok(turn.ok);
  const chat: ToolChat = { kind: "umum", chatId: turn.chatId, messageId: turn.messageId, projectId: null, brandId: null, brandRead: null };
  const card = (code: string) => runTool(s.db, s.nrt, chat, "siapkan_draf", { jenis: "media", kode_proyek: code, media: "gambar", prompt: "a green coffee poster" }, "2026-12-30");
  assert.match(runTool(s.db, s.nrt, chat, "detail_proyek", { kode: p.code }, "2026-12-30").text, /Brand: Robucca\. Baca dengan baca_brand/);
  assert.match(card(p.code).text, /Belum dibuat[\s\S]*#0B3D2E/);
  chat.brandFresh = false;
  assert.equal(card(p.code).error, false);
  assert.equal(card(none.code).error, false, "proyek tanpa brand tidak ditahan");

  // baca_brand di putaran yang sama juga belum cukup.
  const next: ToolChat = { ...chat, brandRead: null };
  assert.equal(runTool(s.db, s.nrt, next, "baca_brand", { nama: "Robucca" }, "2026-12-30").error, false);
  assert.ok(brandGate(s.db, s.nrt, next, p.id));
  next.brandFresh = false;
  assert.equal(brandGate(s.db, s.nrt, next, p.id), null);

  assert.equal(brandGate(s.db, s.nrt, { kind: "proyek", brandId: rob }, p.id), null, "chat proyek sudah membawa brandnya");
  const other = brandGate(s.db, s.nrt, { kind: "proyek", brandId: lain }, p.id)!;
  assert.match(other, /chat umum/);
  assert.doesNotMatch(other, /#0B3D2E/, "pengetahuan brand lain tidak bocor ke chat proyek");
});

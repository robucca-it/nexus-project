import { test } from "node:test";
import assert from "./assertId.ts";
import type { ChatTurn } from "../lib/ai.ts";
import type { ToolUser } from "../lib/assistantTools.ts";
import { MAX_BRIEF_FILES, MAX_BRIEF_FILE_BYTES, type BriefFile } from "../lib/briefFiles.ts";
import { dropFiles, filesNote, holdFiles, readStoredFile, waFiles, webFiles, withFiles } from "../lib/chatFiles.ts";
import { createProject, openDb } from "../lib/db.ts";
import type { ObjectStore } from "../lib/storage.ts";
import { answerWhatsApp, type WaFile } from "../lib/waAnswer.ts";
import { linkByCode, newLinkCode } from "../lib/whatsapp.ts";

const pdfBytes = (mark: string, pad = 0) => Buffer.from(`%PDF-1.4\n<< /Type /Pages /Count 1 >>\n%${mark}${" ".repeat(pad)}\n%%EOF\n`, "latin1");
const file = (name: string, pad = 0): BriefFile => ({ name, mime: "application/pdf", data: pdfBytes(name, pad) });
const user = (content: string): ChatTurn => ({ role: "user", content });
const reply: ChatTurn = { role: "assistant", content: "ok" };
const names = (turns: ChatTurn[]) => turns.map((t) => (t.files ?? []).map((f) => f.name));
const MIN = 60_000;

test("lampiran tetap di giliran pertama dibahas, file sama tidak digandakan", () => {
  const key = webFiles(1);
  holdFiles(key, [file("a.pdf")], 0);
  assert.deepEqual(names(withFiles([user("periksa")], key, 1, 0)), [["a.pdf"]]);
  const next = [user("periksa"), reply, user("lalu?")];
  assert.deepEqual(names(withFiles(next, key, 1, MIN)), [["a.pdf"], [], []]);
  holdFiles(key, [file("a.pdf"), file("b.pdf")], 2 * MIN);
  const both = withFiles(next, key, 1, 2 * MIN);
  assert.deepEqual(names(both), [["a.pdf"], [], ["b.pdf"]]);
  assert.match(filesNote(both), /"a\.pdf", "b\.pdf"/);
  assert.equal(next[0].files, undefined, "riwayat asli tidak diubah");
  // Chat baru dengan kunci yang sama (WhatsApp, percakapan penuh): file pindah ke pertanyaan terakhir.
  assert.deepEqual(names(withFiles([user("x")], key, 2, 3 * MIN)), [["a.pdf", "b.pdf"]]);
  dropFiles(key);
  assert.match(filesNote(withFiles(next, key, 1, 3 * MIN)), /Tidak ada file/);
});

test("lampiran hilang 30 menit setelah pertanyaan terakhir, terpisah per percakapan dan per orang", () => {
  holdFiles(waFiles(1, null), [file("p.pdf")], 0);
  withFiles([user("a")], waFiles(1, null), 1, 25 * MIN);
  assert.deepEqual(names(withFiles([user("a")], waFiles(1, null), 1, 50 * MIN)), [["p.pdf"]]);
  assert.deepEqual(names(withFiles([user("a")], waFiles(1, "g@g.us"), 1, 50 * MIN)), [[]]);
  assert.deepEqual(names(withFiles([user("a")], waFiles(2, null), 1, 50 * MIN)), [[]]);
  assert.deepEqual(names(withFiles([user("a")], waFiles(1, null), 1, 81 * MIN)), [[]]);
});

test("batas lampiran: yang terlama dilepas per percakapan dan untuk seluruh server", () => {
  const MB = 1024 * 1024;
  holdFiles(webFiles(10), Array.from({ length: MAX_BRIEF_FILES }, (_, i) => file(`${i}`)), 0);
  holdFiles(webFiles(10), [file("baru")], 0);
  assert.deepEqual(names(withFiles([user("a")], webFiles(10), 10, 0))[0], ["1", "2", "3", "4", "baru"]);
  holdFiles(webFiles(10), [file("besar1", 6 * MB)], 0);
  holdFiles(webFiles(10), [file("besar2", 6 * MB)], 0);
  assert.deepEqual(names(withFiles([user("a")], webFiles(10), 10, 0))[0], ["besar2"]);
  for (let i = 11; i <= 20; i++) holdFiles(webFiles(i), [file(`f${i}`, 6 * MB)], 0);
  assert.deepEqual(names(withFiles([user("a")], webFiles(10), 10, 0)), [[]], "lebih dari 60 MB: percakapan terlama dilepas");
  assert.deepEqual(names(withFiles([user("a")], webFiles(20), 20, 0)), [["f20"]]);
  for (let i = 10; i <= 20; i++) dropFiles(webFiles(i));
});

test("baca_berkas: hanya divisi sendiri, ukuran diperiksa sebelum diunduh, jumlah per jawaban dibatasi", async () => {
  const db = openDb(":memory:");
  const mk = (agency: "NRT" | "WPB") => createProject(db, { agency, clientId: Number(db.prepare("INSERT INTO clients (name) VALUES ('K')").run().lastInsertRowid), title: agency, kind: "proyek", year: 2026 }).id;
  const wpb = mk("WPB");
  const add = (name: string, size: number, status = "ready") => Number(db.prepare("INSERT INTO files (project_id, name, mime, size_bytes, object_key, status) VALUES (?, ?, 'application/pdf', ?, ?, ?)").run(wpb, name, size, `k/${name}`, status).lastInsertRowid);
  const got: string[] = [];
  let bytes: Uint8Array | null = pdfBytes("denah");
  const store = { get: async (k: string) => { got.push(k); return bytes; } } as unknown as ObjectStore;
  const W: ToolUser = { id: 1, name: "W", agency: "WPB" };
  const read: BriefFile[] = [];
  const id = add("denah.pdf", 100);

  const ok = await readStoredFile(db, store, W, { berkas_id: id }, read);
  assert.equal(ok.error, false, ok.text);
  assert.deepEqual(ok.files?.map((f) => f.name), ["denah.pdf"]);
  assert.equal(read.length, 1);

  got.length = 0;
  for (const [u, input] of [[{ ...W, agency: "NRT" }, { berkas_id: id }], [W, { berkas_id: 999 }], [W, { berkas_id: "1" }], [W, null], [W, { berkas_id: add("belum.pdf", 1, "pending") }]] as [ToolUser, unknown][]) {
    const r = await readStoredFile(db, store, u, input, []);
    assert.equal(r.error, true);
    assert.match(r.text, /tidak ditemukan/);
  }
  assert.match((await readStoredFile(db, store, W, { berkas_id: add("besar.pdf", MAX_BRIEF_FILE_BYTES + 1) }, [])).text, /terlalu besar/);
  assert.match((await readStoredFile(db, store, W, { berkas_id: id }, Array.from({ length: MAX_BRIEF_FILES }, () => file("x")))).text, /Batas file/);
  assert.match((await readStoredFile(db, null, W, { berkas_id: id }, [])).text, /belum aktif/);
  assert.deepEqual(got, [], "yang ditolak tidak diunduh");
  bytes = Buffer.from("PK bukan pdf");
  const bad = await readStoredFile(db, store, W, { berkas_id: id }, []);
  assert.equal(bad.error, true);
  assert.equal(bad.files, undefined);
});

test("file lewat WhatsApp: disimpan dulu bila tanpa teks, jenis lain ditolak, nomor asing tidak diunduh, 'baru' melepas", async () => {
  const db = openDb(":memory:");
  const id = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Ana', 'ana@t.id', 'x', 'WPB', 'staff')").run().lastInsertRowid);
  const PN = "6281111111111@s.whatsapp.net";
  linkByCode(db, newLinkCode(db, id).slice(5), PN, null);
  let fetched = 0;
  const doc = (kind: WaFile["kind"], data: Uint8Array | null = pdfBytes("ramp"), name = "ramp.pdf"): WaFile => ({ name, kind, fetch: async () => { fetched++; return data; } });
  const say = async (f: WaFile | undefined, text: string | null = null, jid = PN) => (await answerWhatsApp(db, { jid, alt: null, text, file: f }))?.text ?? null;
  const kept = () => names(withFiles([user("a")], waFiles(id, null), 1))[0];

  assert.equal(await say(doc("pdf"), null, "6289@s.whatsapp.net"), null);
  assert.match((await say(doc("other", null, "rab.xlsx")))!, /simpan file ini sebagai PDF/i);
  assert.equal(fetched, 0);
  assert.match((await say(doc("pdf")))!, /File diterima.*periksa/);
  assert.deepEqual(kept(), ["ramp.pdf"]);
  assert.match((await say(doc("pdf", null)))!, /tidak dapat dibaca/);
  assert.match((await say(doc("pdf", Buffer.from("bukan pdf"), "palsu.pdf")))!, /palsu\.pdf/);
  assert.deepEqual(kept(), ["ramp.pdf"], "file gagal tidak ikut dipegang");
  await say(undefined, "baru");
  assert.deepEqual(kept(), []);
});

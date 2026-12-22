import { test } from "node:test";
import assert from "./assertId.ts";
import { openDb } from "../lib/db.ts";
import { findLinkCode, getLink, linkByCode, linkedNumber, newLinkCode, setWaChat, toWhatsApp, unlink, userForJid } from "../lib/whatsapp.ts";
import { answerWhatsApp } from "../lib/waAnswer.ts";

function seed() {
  const db = openDb(":memory:");
  const user = (name: string) =>
    Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', 'NRT', 'staff')").run(name, `${name}@t.id`).lastInsertRowid);
  return { db, ana: user("Ana"), budi: user("Budi") };
}

const PN = "6281234567890@s.whatsapp.net";
const LID = "123456789012345@lid";

test("kode tautan: format, sekali pakai, kedaluwarsa", () => {
  const { db, ana } = seed();
  const t0 = new Date("2026-12-22T01:00:00Z");
  const code = newLinkCode(db, ana, t0);
  assert.match(code, /^SORA-[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(findLinkCode(`halo ${code.toLowerCase()} ya`), code.slice(5));
  assert.equal(findLinkCode("SORA-12"), null);
  // Kedaluwarsa setelah 15 menit.
  assert.equal(linkByCode(db, code.slice(5), PN, LID, new Date("2026-12-22T01:16:00Z")), null);
  assert.equal(userForJid(db, PN, null), null);
  // Dalam batas waktu: terhubung, kode habis.
  assert.equal(linkByCode(db, code.slice(5), LID, PN, new Date("2026-12-22T01:05:00Z")), "Ana");
  assert.equal(linkByCode(db, code.slice(5), LID, PN, new Date("2026-12-22T01:06:00Z")), null);
  const l = getLink(db, ana)!;
  assert.equal(l.code, null);
  assert.equal(linkedNumber(l), "+6281234567890");
});

test("pengirim dicocokkan lewat nomor atau LID; satu nomor satu akun", () => {
  const { db, ana, budi } = seed();
  linkByCode(db, newLinkCode(db, ana).slice(5), LID, PN);
  assert.equal(userForJid(db, LID, null)?.name, "Ana");
  assert.equal(userForJid(db, PN, null)?.name, "Ana");
  assert.equal(userForJid(db, "999@lid", PN)?.name, "Ana");
  assert.equal(userForJid(db, "6289999@s.whatsapp.net", null), null);
  setWaChat(db, ana, null);
  // Budi menautkan nomor yang sama: Ana lepas.
  linkByCode(db, newLinkCode(db, budi).slice(5), PN, null);
  assert.equal(userForJid(db, PN, null)?.name, "Budi");
  assert.equal(userForJid(db, LID, null), null);
  assert.equal(getLink(db, ana)?.jid, null);
  unlink(db, budi);
  assert.equal(userForJid(db, PN, null), null);
});

test("kode baru tidak memutus nomor yang sudah terhubung", () => {
  const { db, ana } = seed();
  linkByCode(db, newLinkCode(db, ana).slice(5), PN, null);
  newLinkCode(db, ana);
  assert.equal(userForJid(db, PN, null)?.name, "Ana");
  assert.ok(getLink(db, ana)?.code);
});

test("akun dihapus: tautan WA ikut hilang", () => {
  const { db, ana } = seed();
  linkByCode(db, newLinkCode(db, ana).slice(5), PN, null);
  db.prepare("DELETE FROM users WHERE id=?").run(ana);
  assert.equal(userForJid(db, PN, null), null);
});

test("format WhatsApp: tebal, judul, tautan", () => {
  const md = "## Ringkasan\n\n**3 tugas** telat. Lihat [proyek](/projects/4) atau /leads/12.\n\n\n\nSelesai.";
  assert.equal(
    toWhatsApp(md, "https://office.example.com"),
    "*Ringkasan*\n\n*3 tugas* telat. Lihat proyek (https://office.example.com/projects/4) atau https://office.example.com/leads/12.\n\nSelesai.",
  );
  assert.equal(toWhatsApp("Buka /persetujuan", null), "Buka /persetujuan");
  assert.equal(toWhatsApp("a/leads/1 dan https://x.id/leads/2", "https://o.id"), "a/leads/1 dan https://x.id/leads/2");
});

test("nomor asing didiamkan; kode dan perintah 'baru' dilayani", async () => {
  const { db, ana } = seed();
  let accepted = 0;
  const ask = (text: string | null, jid = PN) => answerWhatsApp(db, { jid, alt: null, text }, () => accepted++);
  assert.equal(await ask("halo"), null);
  assert.equal(await ask(null), null);
  assert.equal(accepted, 0);
  assert.match((await ask(newLinkCode(db, ana)))!.text, /terhubung ke akun Ana/);
  assert.match((await ask("baru"))!.text, /Percakapan baru/);
  assert.match((await ask(null))!.text, /pesan teks/);
  assert.equal(accepted, 3);
});

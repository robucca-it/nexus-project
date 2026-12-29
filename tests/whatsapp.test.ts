import { test } from "node:test";
import assert from "./assertId.ts";
import { openDb } from "../lib/db.ts";
import { findLinkCode, getLink, groupChat, linkByCode, linkedNumber, newLinkCode, setGroupChat, setWaChat, toWhatsApp, unlink, userForJid } from "../lib/whatsapp.ts";
import { answerWhatsApp } from "../lib/waAnswer.ts";
import { startTurn, undoTurn } from "../lib/assistant.ts";
import { runTool } from "../lib/assistantTools.ts";
import { taggedText } from "../wa-bridge/mention.ts";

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
  const md = "## Ringkasan\n\n**3 tugas** telat. Lihat [proyek](/projects/4) atau /projects/12.\n\n\n\nSelesai.";
  assert.equal(
    toWhatsApp(md, "https://office.example.com"),
    "*Ringkasan*\n\n*3 tugas* telat. Lihat proyek (https://office.example.com/projects/4) atau https://office.example.com/projects/12.\n\nSelesai.",
  );
  assert.equal(toWhatsApp("Buka /persetujuan", null), "Buka /persetujuan");
  assert.equal(toWhatsApp("a/projects/1 dan https://x.id/projects/2", "https://o.id"), "a/projects/1 dan https://x.id/projects/2");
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

const GROUP = "120363000000000001@g.us";

test("grup: hanya pesan yang men-tag Sora, lewat nomor atau LID", () => {
  const mine = ["6281111:7@s.whatsapp.net", "555:7@lid"];
  assert.equal(taggedText(mine, ["555@lid"], "@555 tugas hari ini?"), "tugas hari ini?");
  assert.equal(taggedText(mine, ["6281111@s.whatsapp.net", "777@lid"], "tolong @6281111 cek tugas @777"), "tolong cek tugas @777");
  assert.equal(taggedText(mine, ["555@lid"], "@555"), "");
  assert.equal(taggedText(mine, ["555@lid"], "@5551 dan @555 halo\nbaris dua"), "@5551 dan halo\nbaris dua");
  assert.equal(taggedText(mine, ["777@lid"], "@777 halo"), null, "tag orang lain");
  assert.equal(taggedText(mine, ["555@s.whatsapp.net"], "@555 halo"), null, "nomor orang lain yang angkanya sama dengan LID Sora");
  assert.equal(taggedText(mine, null, "Sora, halo"), null, "menyebut nama tanpa tag");
  assert.equal(taggedText([undefined, null], ["555@lid"], "@555 halo"), null);
});

test("grup: penanya tanpa akun didiamkan, kode tautan tidak diproses, 'baru' hanya untuk chat grup itu", async () => {
  const { db, ana, budi } = seed();
  const ask = (text: string | null, jid = PN) => answerWhatsApp(db, { jid, alt: null, group: GROUP, text });
  const code = newLinkCode(db, ana);
  assert.equal(await ask(code), null);
  assert.equal(getLink(db, ana)?.jid, null);
  linkByCode(db, code.slice(5), PN, null);
  assert.match((await ask(""))!.text, /men-tag Sora/);

  const chat = (user: number) => {
    const r = startTurn(db, { user: { id: user, agency: "NRT" }, scope: { kind: "umum" }, chatId: null, text: "x" });
    assert.ok(r.ok);
    return r;
  };
  const priv = chat(ana), grup = chat(ana), lain = chat(budi);
  setWaChat(db, ana, priv.chatId);
  setGroupChat(db, ana, GROUP, grup.chatId);
  setGroupChat(db, budi, GROUP, lain.chatId);
  assert.match((await ask("baru"))!.text, /Percakapan baru/);
  assert.equal(groupChat(db, ana, GROUP), null);
  assert.equal(getLink(db, ana)?.chat_id, priv.chatId, "chat pribadi tidak tersentuh");
  assert.equal(groupChat(db, budi, GROUP), lain.chatId);
  undoTurn(db, lain);
  assert.equal(groupChat(db, budi, GROUP), null, "giliran pertama gagal: tidak menunjuk chat yang sudah dihapus");
});

test("grup: to-do pribadi tidak terbaca, juga saat chat-nya dilanjutkan di web", () => {
  const { db, ana } = seed();
  db.prepare("INSERT INTO todos (user_id, title, due_date) VALUES (?, 'Rahasia Ana', '2026-12-24')").run(ana);
  const user = { id: ana, name: "Ana", agency: "NRT" as const };
  const read = (group: boolean) => {
    const t = startTurn(db, { user, scope: { kind: "umum" }, chatId: null, text: "x" });
    assert.ok(t.ok);
    if (group) setGroupChat(db, ana, GROUP, t.chatId);
    return runTool(db, user, { kind: "umum", chatId: t.chatId, messageId: t.messageId, projectId: null }, "kalender", { bulan: "2026-12" }, "2026-12-22").text;
  };
  assert.match(read(false), /Rahasia Ana/);
  assert.doesNotMatch(read(true), /Rahasia Ana/);
});

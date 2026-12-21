import crypto from "node:crypto";
import { z } from "zod";
import { AiError, streamChat } from "@/lib/ai";
import { MAX_TOOL_ROUNDS, TOOLS, runTool } from "@/lib/assistantTools";
import { busyChats, chatContext, saveReply, startTurn, undoTurn } from "@/lib/assistant";
import { findLinkCode, linkByCode, setWaChat, toWhatsApp, userForJid } from "@/lib/whatsapp";
import { db } from "@/lib/db";
import { todayWIB } from "@/lib/util";

// Pintu masuk jembatan WhatsApp (wa-bridge/bridge.ts). Hanya dari server sendiri:
// - wajib token WA_TOKEN (Authorization: Bearer ...), dan
// - permintaan yang lewat Caddy ditolak: Caddy mengisi X-Forwarded-For dengan IP pengunjung, sedangkan
//   jembatan memanggil 127.0.0.1 langsung (Next.js sendiri hanya menambahkan alamat loopback).
// Jawaban: {reply: string | null}. null = jangan balas apa pun.
// Pesan dari nomor yang belum terhubung tidak dijawab Sora; paling banyak satu petunjuk per nomor per hari.

export const maxDuration = 300;

const Input = z.object({
  jid: z.string().min(3).max(120),
  alt: z.string().max(120).nullable().default(null),
  text: z.string().max(20_000).nullable(),
});

type Memo = { hinted: Map<string, number>; tries: Map<string, number[]> };
const memo: Memo = ((globalThis as { __soraWa?: Memo }).__soraWa ??= { hinted: new Map(), tries: new Map() });
const HOUR = 3_600_000;
const MAX_CODE_TRIES = 5;

const reply = (text: string | null) => Response.json({ reply: text });
const notFound = () => new Response(null, { status: 404 });

function tokenOk(req: Request): boolean {
  const want = process.env.WA_TOKEN ?? "";
  const got = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? "";
  if (want.length < 32) return false;
  const h = (s: string) => crypto.createHash("sha256").update(s).digest();
  return crypto.timingSafeEqual(h(want), h(got));
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const fromLocal = (req: Request) => (req.headers.get("x-forwarded-for") ?? "").split(",").every((ip) => ip.trim() === "" || LOOPBACK.has(ip.trim()));

const baseUrl = () => (process.env.APP_URL ?? "").replace(/\/+$/, "") || null;

export async function POST(req: Request) {
  if (!fromLocal(req) || !tokenOk(req)) return notFound();
  const input = Input.safeParse(await req.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Isian nggak valid." }, { status: 400 });
  const { jid, alt, text } = input.data;
  const conn = db();
  const now = Date.now();

  const code = text ? findLinkCode(text) : null;
  if (code) {
    // Batasi tebakan kode per nomor.
    const tries = (memo.tries.get(jid) ?? []).filter((t) => now - t < HOUR);
    if (tries.length >= MAX_CODE_TRIES) return reply("Terlalu banyak kode salah. Coba lagi sejam lagi.");
    const name = linkByCode(conn, code, jid, alt);
    if (!name) {
      memo.tries.set(jid, [...tries, now]);
      return reply("Kodenya salah atau udah kedaluwarsa. Buat kode baru di halaman Akun.");
    }
    memo.tries.delete(jid);
    return reply(`Nomor ini udah terhubung ke akun ${name}. Sekarang kamu bisa ngobrol sama Sora di sini. Ketik *baru* kalau mau mulai chat baru.`);
  }

  const user = userForJid(conn, jid, alt);
  if (!user) {
    if (now - (memo.hinted.get(jid) ?? 0) < 24 * HOUR) return reply(null);
    memo.hinted.set(jid, now);
    return reply("Nomor ini belum terhubung ke Narta Dev. Buka halaman Akun, pilih Hubungkan WhatsApp, lalu kirim kodenya ke sini.");
  }
  if (!text?.trim()) return reply("Sora baru bisa baca pesan teks.");
  if (/^\/?(baru|chat baru)$/i.test(text.trim())) {
    setWaChat(conn, user.id, null);
    return reply("Oke, kita mulai chat baru.");
  }
  if (user.chat_id !== null && busyChats.has(user.chat_id)) return reply("Sora masih jawab pesan sebelumnya. Tunggu sebentar.");

  let note = "";
  let turn = startTurn(conn, { user, scope: { kind: "umum" }, chatId: user.chat_id, text });
  if (!turn.ok && user.chat_id !== null) {
    // Chat WA penuh atau dihapus dari web: lanjut di chat baru.
    if (turn.error.includes("panjang")) note = "_Chat lama udah penuh, ini chat baru._\n\n";
    turn = startTurn(conn, { user, scope: { kind: "umum" }, chatId: null, text });
  }
  if (!turn.ok) return reply(turn.error);
  if (turn.createdChat) {
    setWaChat(conn, user.id, turn.chatId);
    conn.prepare("UPDATE assistant_chats SET title = substr('WhatsApp · ' || title, 1, 80) WHERE id=?").run(turn.chatId);
  }
  const ctx = chatContext(conn, user, turn.scope);
  if (!ctx) {
    undoTurn(conn, turn);
    return reply("Sora gagal jawab. Coba tanya lagi.");
  }

  busyChats.add(turn.chatId);
  try {
    const chat = { kind: ctx.kind, chatId: turn.chatId, messageId: turn.messageId, projectId: null, brandId: null, brandRead: null };
    const today = todayWIB();
    const tools = { defs: TOOLS, maxRounds: MAX_TOOL_ROUNDS, run: (name: string, args: unknown) => runTool(conn, user, chat, name, args, today), onTool: () => {} };
    const r = await streamChat("assistant_chat", user.id, ctx.context, turn.turns, () => {}, ctx.brand?.text ?? null, ctx.kind, tools);
    saveReply(conn, turn.chatId, r.truncated ? `${r.text}\n\n(Jawaban terpotong karena terlalu panjang. Minta asisten melanjutkan bila perlu.)` : r.text);
    // Kartu draf (Jalankan) dan usulan (Setujui) hanya bisa ditekan di web.
    const cards = conn
      .prepare("SELECT (SELECT COUNT(*) FROM assistant_actions WHERE message_id=?) + (SELECT COUNT(*) FROM assistant_changes WHERE message_id=?) AS n")
      .get(turn.messageId, turn.messageId) as { n: number };
    const base = baseUrl();
    const link = cards.n > 0 ? `\n\nKartunya ada di web: ${base ?? ""}/asisten?c=${turn.chatId}` : "";
    return reply(toWhatsApp(`${note}${r.text}${link}`, base));
  } catch (e) {
    undoTurn(conn, turn);
    if (turn.createdChat) setWaChat(conn, user.id, null);
    if (!(e instanceof AiError)) console.error("[wa]", e);
    return reply(e instanceof AiError ? e.message : "Sora gagal jawab. Coba tanya lagi.");
  } finally {
    busyChats.delete(turn.chatId);
  }
}

// Jawab satu pesan WhatsApp yang masuk ke nomor Sora (dipanggil oleh lib/waProcess.ts).
// Pesan dari nomor yang belum terhubung DIDIAMKAN (tidak dibalas, tidak ditandai dibaca): kalau QR keliru
// di-scan dengan nomor pribadi, orang lain tidak menerima balasan otomatis apa pun.
// Kembalian: teks balasan, atau null = jangan balas apa pun. onAccept dipanggil bila pesan akan dilayani.
import { MAX_TOOL_ROUNDS, TOOLS, runTool } from "./assistantTools.ts";
import { busyChats, chatContext, saveReply, startTurn, undoTurn } from "./assistant.ts";
import { findLinkCode, linkByCode, setWaChat, toWhatsApp, userForJid, waBaseUrl } from "./whatsapp.ts";
import type { DB } from "./db.ts";
import { todayWIB } from "./util.ts";

const codeTries: Map<string, number[]> = ((globalThis as { __soraWaTries?: Map<string, number[]> }).__soraWaTries ??= new Map());
const HOUR = 3_600_000;
const MAX_CODE_TRIES = 5;

export async function answerWhatsApp(conn: DB, m: { jid: string; alt: string | null; text: string | null }, onAccept: () => void = () => {}): Promise<string | null> {
  const { jid, alt, text } = m;
  const now = Date.now();

  const code = text ? findLinkCode(text) : null;
  if (code) {
    onAccept();
    // Batasi tebakan kode per nomor.
    const tries = (codeTries.get(jid) ?? []).filter((t) => now - t < HOUR);
    if (tries.length >= MAX_CODE_TRIES) return "Terlalu banyak kode salah. Coba lagi sejam lagi.";
    const name = linkByCode(conn, code, jid, alt);
    if (!name) {
      codeTries.set(jid, [...tries, now]);
      return "Kodenya salah atau udah kedaluwarsa. Buat kode baru di halaman Akun.";
    }
    codeTries.delete(jid);
    return `Nomor ini udah terhubung ke akun ${name}. Sekarang kamu bisa ngobrol sama Sora di sini. Ketik *baru* kalau mau mulai chat baru.`;
  }

  const user = userForJid(conn, jid, alt);
  if (!user) return null;
  onAccept();
  if (!text?.trim()) return "Sora baru bisa baca pesan teks.";
  if (/^\/?(baru|chat baru)$/i.test(text.trim())) {
    setWaChat(conn, user.id, null);
    return "Oke, kita mulai chat baru.";
  }
  if (user.chat_id !== null && busyChats.has(user.chat_id)) return "Sora masih jawab pesan sebelumnya. Tunggu sebentar.";

  let note = "";
  let turn = startTurn(conn, { user, scope: { kind: "umum" }, chatId: user.chat_id, text });
  if (!turn.ok && user.chat_id !== null) {
    // Chat WA penuh atau dihapus dari web: lanjut di chat baru.
    if (turn.error.includes("udah panjang")) note = "_Chat lama udah penuh, ini chat baru._\n\n";
    turn = startTurn(conn, { user, scope: { kind: "umum" }, chatId: null, text });
  }
  if (!turn.ok) return turn.error;
  if (turn.createdChat) {
    setWaChat(conn, user.id, turn.chatId);
    conn.prepare("UPDATE assistant_chats SET title = substr('WhatsApp · ' || title, 1, 80) WHERE id=?").run(turn.chatId);
  }
  const ctx = chatContext(conn, user, turn.scope);
  if (!ctx) {
    undoTurn(conn, turn);
    return "Sora gagal jawab. Coba tanya lagi.";
  }

  // Dimuat saat dipakai: lib/ai.ts khusus server ("server-only"), sedangkan jalur di atas diuji langsung.
  const { AiError, streamChat } = await import("./ai.ts");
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
    const base = waBaseUrl(conn);
    const link = cards.n > 0 ? `\n\nKartunya ada di web: ${base ?? ""}/asisten?c=${turn.chatId}` : "";
    return toWhatsApp(`${note}${r.text}${link}`, base);
  } catch (e) {
    undoTurn(conn, turn);
    if (!(e instanceof AiError)) console.error("[wa]", e);
    return e instanceof AiError ? e.message : "Sora gagal jawab. Coba tanya lagi.";
  } finally {
    busyChats.delete(turn.chatId);
  }
}

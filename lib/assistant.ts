// Asisten AI per proyek: penyimpanan percakapan dan konteks proyek yang dikirim ke AI.
// Pemanggilan AI-nya sendiri ada di lib/ai.ts (streamChat). Tidak bergantung pada Next.js.
import { modelContext } from "./model3d.ts";
import type { DB } from "./db.ts";
import { AGENCIES, PROJECT_KINDS, PROJECT_STATUSES, TASK_STATUSES } from "./config.ts";
import type { ChatTurn } from "./ai.ts";

/** Panjang satu pesan pengguna. */
export const MAX_MESSAGE_CHARS = 4000;
/**
 * Pesan per percakapan (pengguna + asisten). Seluruh riwayat dikirim ulang ke AI di setiap
 * giliran, jadi percakapan tanpa batas berarti biaya per jawaban yang terus naik.
 */
export const MAX_CHAT_MESSAGES = 30;

export type Chat = { id: number; project_id: number; title: string; creator: string | null; created_at: string; messages: number };
export type ChatMessage = { id: number; role: "user" | "assistant"; author: string | null; body: string; at: string };

export function listChats(conn: DB, projectId: number): Chat[] {
  return conn
    .prepare(
      `SELECT c.id, c.project_id, c.title, u.name AS creator, c.created_at, (SELECT COUNT(*) FROM assistant_messages m WHERE m.chat_id=c.id) AS messages
       FROM assistant_chats c LEFT JOIN users u ON u.id=c.created_by WHERE c.project_id=? ORDER BY c.id DESC LIMIT 100`,
    )
    .all(projectId) as Chat[];
}

/** Pesan satu percakapan, waktu dalam WIB. Kosong bila percakapan bukan milik proyek itu. */
export function chatMessages(conn: DB, projectId: number, chatId: number): ChatMessage[] {
  return conn
    .prepare(
      `SELECT m.id, m.role, u.name AS author, m.body, strftime('%Y-%m-%d %H:%M', m.created_at, '+7 hours') AS at
       FROM assistant_messages m JOIN assistant_chats c ON c.id=m.chat_id LEFT JOIN users u ON u.id=m.user_id
       WHERE m.chat_id=? AND c.project_id=? ORDER BY m.id`,
    )
    .all(chatId, projectId) as ChatMessage[];
}

export type Turn = { chatId: number; messageId: number; createdChat: boolean; turns: ChatTurn[] };

/**
 * Catat pesan pengguna (membuat percakapan baru bila chatId null) dan kembalikan riwayat yang
 * akan dikirim ke AI. Bila AI lalu gagal, panggil undoTurn supaya tidak ada pesan menggantung.
 */
export function startTurn(conn: DB, o: { projectId: number; chatId: number | null; userId: number; text: string }): ({ ok: true } & Turn) | { ok: false; error: string } {
  const text = o.text.trim();
  if (!text) return { ok: false, error: "Tulis dulu pertanyaannya." };
  if (text.length > MAX_MESSAGE_CHARS) return { ok: false, error: `Pesan terlalu panjang (maksimal ${MAX_MESSAGE_CHARS.toLocaleString("id-ID")} karakter).` };
  return conn.transaction((): ({ ok: true } & Turn) | { ok: false; error: string } => {
    let chatId = o.chatId;
    const createdChat = chatId === null;
    if (chatId === null) {
      const title = text.replace(/\s+/g, " ").slice(0, 80);
      chatId = Number(conn.prepare("INSERT INTO assistant_chats (project_id, title, created_by) VALUES (?, ?, ?)").run(o.projectId, title, o.userId).lastInsertRowid);
    } else if (!conn.prepare("SELECT 1 FROM assistant_chats WHERE id=? AND project_id=?").get(chatId, o.projectId)) {
      return { ok: false, error: "Percakapan tidak ditemukan." };
    }
    const prior = conn.prepare("SELECT role, body AS content FROM assistant_messages WHERE chat_id=? ORDER BY id").all(chatId) as ChatTurn[];
    if (prior.length + 2 > MAX_CHAT_MESSAGES) return { ok: false, error: "Percakapan ini sudah panjang. Mulai percakapan baru supaya jawaban tetap tajam dan hemat." };
    const messageId = Number(conn.prepare("INSERT INTO assistant_messages (chat_id, role, user_id, body) VALUES (?, 'user', ?, ?)").run(chatId, o.userId, text).lastInsertRowid);
    // Pesan berurutan dari peran yang sama hanya terjadi bila server berhenti di tengah jawaban
    // (pertanyaan tersimpan, jawaban tidak). Digabung supaya riwayat ke AI selalu berselang-seling.
    const turns: ChatTurn[] = [];
    for (const m of [...prior, { role: "user" as const, content: text }]) {
      const last = turns.at(-1);
      if (last && last.role === m.role) last.content += `\n\n${m.content}`;
      else turns.push({ role: m.role, content: m.content });
    }
    return { ok: true, chatId, messageId, createdChat, turns };
  })();
}

/** Batalkan giliran yang gagal: hapus pesan pengguna tadi, dan percakapannya bila baru dibuat. */
export function undoTurn(conn: DB, t: Pick<Turn, "chatId" | "messageId" | "createdChat">) {
  conn.prepare("DELETE FROM assistant_messages WHERE id=? AND chat_id=?").run(t.messageId, t.chatId);
  if (t.createdChat) conn.prepare("DELETE FROM assistant_chats WHERE id=? AND NOT EXISTS (SELECT 1 FROM assistant_messages WHERE chat_id=?)").run(t.chatId, t.chatId);
}

export function saveReply(conn: DB, chatId: number, text: string): number {
  return Number(conn.prepare("INSERT INTO assistant_messages (chat_id, role, body) VALUES (?, 'assistant', ?)").run(chatId, text).lastInsertRowid);
}

export function deleteChat(conn: DB, projectId: number, chatId: number): boolean {
  return conn.prepare("DELETE FROM assistant_chats WHERE id=? AND project_id=?").run(chatId, projectId).changes === 1;
}

const clip = (s: string | null | undefined, max: number) => (s ? (s.length > max ? `${s.slice(0, max)}…` : s) : "(kosong)");

/**
 * Ringkasan proyek untuk AI: hanya yang tercatat di aplikasi. Sengaja tanpa uang (status DP),
 * tanpa kontak klien, dan tanpa isi chat mentah dari lead.
 */
export function projectContext(conn: DB, projectId: number): string | null {
  const p = conn
    .prepare("SELECT p.code, p.agency, p.title, p.kind, p.status, p.scope, p.start_date, p.due_date, c.name AS client, c.city FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(projectId) as { code: string; agency: keyof typeof AGENCIES; title: string; kind: keyof typeof PROJECT_KINDS; status: string; scope: string | null; start_date: string | null; due_date: string | null; client: string; city: string | null } | undefined;
  if (!p) return null;
  const lines = [
    `Proyek: ${p.title} (${p.code})`,
    `Divisi: ${AGENCIES[p.agency]}. Jenis: ${PROJECT_KINDS[p.kind]}. Status: ${PROJECT_STATUSES[p.status as keyof typeof PROJECT_STATUSES] ?? p.status}.`,
    `Klien: ${p.client}${p.city ? `, ${p.city}` : ""}.`,
    `Mulai: ${p.start_date ?? "belum ditentukan"}. Tenggat: ${p.due_date ?? "belum ditentukan"}.`,
    `Scope: ${clip(p.scope, 3000)}`,
  ];
  const s = conn.prepare("SELECT brief, audience, tone, pillars FROM content_strategies WHERE project_id=?").get(projectId) as { brief: string; audience: string | null; tone: string | null; pillars: string } | undefined;
  if (s) {
    let pillars: string[] = [];
    try {
      pillars = (JSON.parse(s.pillars) as { name?: unknown }[]).flatMap((x) => (typeof x?.name === "string" ? [x.name] : []));
    } catch {
      // Kolom pillars rusak: lewati, jangan gagalkan percakapan.
    }
    lines.push(`Strategi konten. Brief: ${clip(s.brief, 2000)} Audiens: ${clip(s.audience, 500)} Tone: ${clip(s.tone, 300)} Pilar: ${pillars.join(", ") || "(kosong)"}`);
  }
  const tasks = conn
    .prepare("SELECT title, status, due_date FROM tasks WHERE project_id=? AND status!='selesai' ORDER BY due_date IS NULL, due_date, id LIMIT 30")
    .all(projectId) as { title: string; status: keyof typeof TASK_STATUSES; due_date: string | null }[];
  const models = modelContext(conn, projectId);
  if (models) lines.push(models);
  lines.push(tasks.length ? `Tugas terbuka:\n${tasks.map((t) => `- ${clip(t.title, 200)} [${TASK_STATUSES[t.status] ?? t.status}${t.due_date ? `, tenggat ${t.due_date}` : ""}]`).join("\n")}` : "Tugas terbuka: tidak ada.");
  return lines.join("\n");
}

/** Batas transkrip yang dikirim ke AI pengusul memori; bagian terbaru yang dipertahankan. */
export const MAX_TRANSCRIPT_CHARS = 30_000;

/**
 * Transkrip satu percakapan untuk AI pengusul memori: pesan tim ditandai nama penulisnya, jawaban
 * asisten ditandai "Asisten", supaya AI bisa membedakan pernyataan tim dari saran AI.
 * null = percakapan tidak ada di proyek ini.
 */
export function chatTranscript(conn: DB, projectId: number, chatId: number): { text: string; messages: number } | null {
  const msgs = chatMessages(conn, projectId, chatId);
  if (!msgs.length) return null;
  let text = msgs.map((m) => `${m.role === "assistant" ? "Asisten" : `${m.author ?? "Anggota tim"} (tim)`}: ${m.body}`).join("\n\n");
  if (text.length > MAX_TRANSCRIPT_CHARS) text = `(bagian awal percakapan dipotong)\n\n${text.slice(-MAX_TRANSCRIPT_CHARS)}`;
  return { text, messages: msgs.length };
}

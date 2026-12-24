// Asisten AI tunggal: penyimpanan percakapan, batas akses, dan konteks yang dikirim ke AI.
// Pemanggilan AI-nya sendiri ada di lib/ai.ts (streamChat). Tidak bergantung pada Next.js.
import { modelContext } from "./model3d.ts";
import type { DB } from "./db.ts";
import { avatarUrl } from "./avatars.ts";
import { AGENCIES, PROJECT_KINDS, PROJECT_STATUSES, TASK_STATUSES, type Agency } from "./config.ts";
import { m, pick } from "./i18n.ts";
import { hideCodes } from "./projectNames.ts";
import type { ChatTurn } from "./ai.ts";
import { brandContext, brandProjects, type BrandContext } from "./brands.ts";

/** Panjang satu pesan pengguna. */
export const MAX_MESSAGE_CHARS = 4000;
/**
 * Pesan per percakapan (pengguna + asisten). Seluruh riwayat dikirim ulang ke AI di setiap
 * giliran, jadi percakapan tanpa batas berarti biaya per jawaban yang terus naik.
 */
export const MAX_CHAT_MESSAGES = 30;

export type Viewer = { id: number; agency: Agency | "ALL" };

/**
 * Percakapan yang sedang dijawab: satu jawaban pada satu waktu per percakapan. Dipakai bersama oleh
 * web (app/asisten/kirim) dan WhatsApp (app/api/wa); disimpan di globalThis supaya satu Set untuk semua rute.
 */
export const busyChats: Set<number> = ((globalThis as { __soraBusy?: Set<number> }).__soraBusy ??= new Set<number>());

/**
 * Konteks satu percakapan. proyek: terlihat oleh divisi proyek itu. brand: terlihat oleh divisi
 * brand itu. umum: privat milik pembuatnya (termasuk terhadap super admin).
 */
export type Scope = { kind: "umum" } | { kind: "proyek"; projectId: number } | { kind: "brand"; brandId: number };

export type Chat = {
  id: number;
  title: string;
  creator: string | null;
  created_at: string;
  last_at: string;
  messages: number;
  scope: Scope;
  /** Nama konteks untuk tampilan: kode + judul proyek, nama brand, atau "Umum". */
  label: string;
};
export type ChatMessage = { id: number; role: "user" | "assistant"; authorId: number | null; author: string | null; photo: string | null; body: string; at: string };

// Satu-satunya aturan siapa boleh melihat percakapan. Dipakai semua fungsi di bawah.
const VISIBLE = `
  FROM assistant_chats c
  LEFT JOIN projects p ON p.id=c.project_id
  LEFT JOIN brands b ON b.id=c.brand_id
  LEFT JOIN users u ON u.id=c.created_by
  WHERE ((c.project_id IS NULL AND c.brand_id IS NULL AND c.created_by=@uid)
      OR (p.id IS NOT NULL AND (@ag IS NULL OR p.agency=@ag))
      OR (b.id IS NOT NULL AND (@ag IS NULL OR b.agency=@ag)))`;
const COLS = `c.id, c.title, u.name AS creator, c.created_at, c.project_id, c.brand_id, p.title AS project_title, b.name AS brand_name,
  (SELECT COUNT(*) FROM assistant_messages m WHERE m.chat_id=c.id) AS messages,
  COALESCE((SELECT MAX(m.created_at) FROM assistant_messages m WHERE m.chat_id=c.id), c.created_at) AS last_at`;
type Row = Omit<Chat, "scope" | "label"> & { project_id: number | null; brand_id: number | null; project_title: string | null; brand_name: string | null };

const params = (u: Viewer) => ({ uid: u.id, ag: u.agency === "ALL" ? null : u.agency });

function toChat(r: Row): Chat {
  const scope: Scope = r.project_id ? { kind: "proyek", projectId: r.project_id } : r.brand_id ? { kind: "brand", brandId: r.brand_id } : { kind: "umum" };
  const label = r.project_id ? r.project_title! : r.brand_id ? `Brand ${r.brand_name}` : m("Umum", "General");
  const { project_id: _p, brand_id: _b, project_title: _t, brand_name: _n, ...rest } = r;
  return { ...rest, scope, label };
}

/** Percakapan yang boleh dilihat user, terbaru dulu. `only` = saring ke satu konteks. */
export function listChats(conn: DB, u: Viewer, only?: Scope): Chat[] {
  const filter = !only ? "" : only.kind === "proyek" ? " AND c.project_id=@pid" : only.kind === "brand" ? " AND c.brand_id=@bid" : " AND c.project_id IS NULL AND c.brand_id IS NULL";
  const rows = conn
    .prepare(`SELECT ${COLS} ${VISIBLE}${filter} ORDER BY last_at DESC, c.id DESC LIMIT 100`)
    .all({ ...params(u), pid: only?.kind === "proyek" ? only.projectId : null, bid: only?.kind === "brand" ? only.brandId : null }) as Row[];
  return rows.map(toChat);
}

/** Satu percakapan, atau null bila tidak ada atau tidak boleh dilihat (tidak dibedakan). */
export function getChat(conn: DB, u: Viewer, chatId: number): Chat | null {
  const r = conn.prepare(`SELECT ${COLS} ${VISIBLE} AND c.id=@id`).get({ ...params(u), id: chatId }) as Row | undefined;
  return r ? toChat(r) : null;
}

/** Boleh membuka percakapan baru di konteks ini? Konteks yang tidak ada = tidak boleh. */
export function canUseScope(conn: DB, u: Viewer, s: Scope): boolean {
  if (s.kind === "umum") return true;
  const row = (s.kind === "proyek"
    ? conn.prepare("SELECT agency FROM projects WHERE id=?").get(s.projectId)
    : conn.prepare("SELECT agency FROM brands WHERE id=? AND archived_at IS NULL").get(s.brandId)) as { agency: string } | undefined;
  return !!row && (u.agency === "ALL" || u.agency === row.agency);
}

/** Pesan satu percakapan, waktu dalam WIB. Kosong bila percakapan tidak boleh dilihat. */
export function chatMessages(conn: DB, u: Viewer, chatId: number): ChatMessage[] {
  if (!getChat(conn, u, chatId)) return [];
  const rows = conn
    .prepare(
      `SELECT m.id, m.role, u.id AS authorId, u.name AS author, u.avatar, m.body, strftime('%Y-%m-%d %H:%M', m.created_at, '+7 hours') AS at
       FROM assistant_messages m LEFT JOIN users u ON u.id=m.user_id WHERE m.chat_id=? ORDER BY m.id`,
    )
    .all(chatId) as (Omit<ChatMessage, "photo"> & { avatar: string | null })[];
  const ag = u.agency === "ALL" ? null : u.agency;
  return rows.map(({ avatar, ...r }) => ({ ...r, body: r.role === "assistant" ? hideCodes(conn, ag, r.body) : r.body, photo: avatarUrl(r.authorId, avatar) }));
}

export type Turn = { chatId: number; messageId: number; createdChat: boolean; turns: ChatTurn[]; scope: Scope };
/** code: "not_found" = konteks/percakapan tidak ada atau tanpa akses; "full" = percakapan mencapai batas pesan. */
export type TurnError = { ok: false; code?: "not_found" | "full"; error: string };

/**
 * Catat pesan pengguna dan kembalikan riwayat yang akan dikirim ke AI. chatId null = percakapan
 * baru di konteks `scope`; chatId terisi = konteks diambil dari percakapan itu (scope diabaikan).
 * Bila AI lalu gagal, panggil undoTurn supaya tidak ada pesan menggantung.
 */
export function startTurn(
  conn: DB,
  o: { user: Viewer; scope: Scope; chatId: number | null; text: string },
): ({ ok: true } & Turn) | TurnError {
  const text = o.text.trim();
  if (!text) return { ok: false, error: m("Tulis pertanyaan terlebih dahulu.", "Enter a question first.") };
  if (text.length > MAX_MESSAGE_CHARS) return { ok: false, error: m(`Pesan terlalu panjang (maksimal ${MAX_MESSAGE_CHARS.toLocaleString("id-ID")} karakter).`, `The message is too long (maximum ${MAX_MESSAGE_CHARS.toLocaleString("en-GB")} characters).`) };
  return conn.transaction((): ({ ok: true } & Turn) | TurnError => {
    let chatId = o.chatId;
    let scope = o.scope;
    const createdChat = chatId === null;
    if (chatId === null) {
      if (!canUseScope(conn, o.user, scope)) return { ok: false, code: "not_found", error: m("Proyek atau brand tidak ditemukan.", "Project or brand not found.") };
      const title = text.replace(/\s+/g, " ").slice(0, 80);
      chatId = Number(
        conn
          .prepare("INSERT INTO assistant_chats (project_id, brand_id, title, created_by) VALUES (?, ?, ?, ?)")
          .run(scope.kind === "proyek" ? scope.projectId : null, scope.kind === "brand" ? scope.brandId : null, title, o.user.id).lastInsertRowid,
      );
    } else {
      const chat = getChat(conn, o.user, chatId);
      if (!chat) return { ok: false, code: "not_found", error: m("Percakapan tidak ditemukan.", "Conversation not found.") };
      scope = chat.scope;
    }
    const prior = conn.prepare("SELECT role, body AS content FROM assistant_messages WHERE chat_id=? ORDER BY id").all(chatId) as ChatTurn[];
    if (prior.length + 2 > MAX_CHAT_MESSAGES) return { ok: false, code: "full", error: m("Percakapan ini sudah terlalu panjang. Mulai percakapan baru agar jawaban tetap terarah.", "This conversation is too long. Start a new one to keep responses focused.") };
    const messageId = Number(conn.prepare("INSERT INTO assistant_messages (chat_id, role, user_id, body) VALUES (?, 'user', ?, ?)").run(chatId, o.user.id, text).lastInsertRowid);
    // Pesan berurutan dari peran yang sama hanya terjadi bila server berhenti di tengah jawaban
    // (pertanyaan tersimpan, jawaban tidak). Digabung supaya riwayat ke AI selalu berselang-seling.
    const turns: ChatTurn[] = [];
    for (const m of [...prior, { role: "user" as const, content: text }]) {
      const last = turns.at(-1);
      if (last && last.role === m.role) last.content += `\n\n${m.content}`;
      else turns.push({ role: m.role, content: m.content });
    }
    return { ok: true, chatId, messageId, createdChat, turns, scope };
  })();
}

/** Batalkan giliran yang gagal: hapus pesan pengguna tadi, dan percakapannya bila baru dibuat. */
export function undoTurn(conn: DB, t: Pick<Turn, "chatId" | "messageId" | "createdChat">) {
  // Usulan perubahan dari jawaban yang gagal ikut dibuang (FK-nya SET NULL supaya jejak keputusan tetap ada).
  conn.prepare("DELETE FROM assistant_changes WHERE message_id=? AND status='menunggu'").run(t.messageId);
  // Invoice yang langsung dibuat di giliran ini juga: pengguna melihat "gagal" dan akan meminta lagi, jadi tanpa ini invoicenya ganda.
  const made = "message_id=? AND kind='buat_invoice' AND status='disetujui' AND decided_by=created_by";
  conn.prepare(`DELETE FROM invoices WHERE status='draf' AND '/invoice/' || id IN (SELECT href FROM assistant_changes WHERE ${made})`).run(t.messageId);
  conn.prepare(`DELETE FROM assistant_changes WHERE ${made}`).run(t.messageId);
  conn.prepare("DELETE FROM assistant_messages WHERE id=? AND chat_id=?").run(t.messageId, t.chatId);
  if (t.createdChat) conn.prepare("DELETE FROM assistant_chats WHERE id=? AND NOT EXISTS (SELECT 1 FROM assistant_messages WHERE chat_id=?)").run(t.chatId, t.chatId);
}

export function saveReply(conn: DB, chatId: number, text: string): number {
  return Number(conn.prepare("INSERT INTO assistant_messages (chat_id, role, body) VALUES (?, 'assistant', ?)").run(chatId, text).lastInsertRowid);
}

/** Hapus percakapan yang boleh dilihat user (chat umum: hanya pembuatnya). */
export function deleteChat(conn: DB, u: Viewer, chatId: number): boolean {
  if (!getChat(conn, u, chatId)) return false;
  return conn.prepare("DELETE FROM assistant_chats WHERE id=?").run(chatId).changes === 1;
}

/** Konteks untuk chat umum: siapa yang bertanya, tanpa data proyek atau brand. */
export function generalContext(u: { name: string; agency: Agency | "ALL" }): string {
  const div = u.agency === "ALL" ? "semua divisi (super admin)" : AGENCIES[u.agency];
  return `Chat umum, tidak terikat proyek atau brand.\nYang bertanya: ${u.name}, divisi ${div}.`;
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
  return pick(lines.join("\n"), "id");
}

/** Batas transkrip yang dikirim ke AI pengusul memori; bagian terbaru yang dipertahankan. */
export const MAX_TRANSCRIPT_CHARS = 30_000;

/**
 * Transkrip satu percakapan untuk AI pengusul memori: pesan tim ditandai nama penulisnya, jawaban
 * asisten ditandai "Asisten", supaya AI bisa membedakan pernyataan tim dari saran AI.
 * null = percakapan tidak ada atau tidak boleh dilihat.
 */
export function chatTranscript(conn: DB, u: Viewer, chatId: number): { text: string; messages: number } | null {
  const msgs = chatMessages(conn, u, chatId);
  if (!msgs.length) return null;
  let text = msgs.map((m) => `${m.role === "assistant" ? "Sora" : `${m.author ?? "Anggota tim"} (tim)`}: ${m.body}`).join("\n\n");
  if (text.length > MAX_TRANSCRIPT_CHARS) text = `(bagian awal percakapan dipotong)\n\n${text.slice(-MAX_TRANSCRIPT_CHARS)}`;
  return { text, messages: msgs.length };
}

export type ChatContext = {
  /** Teks di dalam <konteks>. */
  context: string;
  /** Pengetahuan brand resmi, bila konteks ini punya brand yang aktif dan boleh diakses. */
  brand: BrandContext | null;
  kind: "proyek" | "brand" | "umum";
};

/**
 * Konteks yang dikirim ke AI untuk satu percakapan. null = proyek/brand-nya sudah tidak ada atau
 * tidak boleh diakses user ini (akses dicek ulang di setiap giliran, bukan hanya saat chat dibuat).
 */
export function chatContext(conn: DB, u: Viewer & { name: string; role: "admin" | "staff" }, scope: Scope): ChatContext | null {
  if (scope.kind === "umum") return { context: generalContext(u), brand: null, kind: "umum" };
  if (scope.kind === "proyek") {
    const p = conn.prepare("SELECT agency, brand_id FROM projects WHERE id=?").get(scope.projectId) as { agency: string; brand_id: number | null } | undefined;
    if (!p || !(u.agency === "ALL" || u.agency === p.agency)) return null;
    const context = projectContext(conn, scope.projectId);
    if (!context) return null;
    return { context, brand: p.brand_id ? brandContext(conn, u, p.brand_id) : null, kind: "proyek" };
  }
  const b = conn.prepare("SELECT name, agency FROM brands WHERE id=?").get(scope.brandId) as { name: string; agency: Agency } | undefined;
  if (!b || !(u.agency === "ALL" || u.agency === b.agency)) return null;
  const projects = brandProjects(conn, u, scope.brandId).slice(0, 20);
  const list = projects.length ? projects.map((p) => `- ${p.code}: ${clip(p.title, 120)} [${PROJECT_STATUSES[p.status as keyof typeof PROJECT_STATUSES] ?? p.status}]`).join("\n") : "(belum ada)";
  const context = `Chat tingkat brand ${b.name}, tidak terikat satu proyek. Divisi: ${AGENCIES[b.agency]}.\nProyek brand ini:\n${list}`;
  return { context: pick(context, "id"), brand: brandContext(conn, u, scope.brandId), kind: "brand" };
}

/**
 * Konteks dari parameter alamat: ?proyek=ID, ?brand=ID, atau ?ke=proyek:ID / brand:ID (dari pilihan
 * konteks di halaman); selain itu chat umum. Akses belum dicek di sini (lihat canUseScope).
 */
export function scopeFromParams(sp: { proyek?: string | string[]; brand?: string | string[]; ke?: string | string[] }): Scope {
  const n = (v: unknown) => (typeof v === "string" && /^\d{1,9}$/.test(v) ? Number(v) : 0);
  const ke = typeof sp.ke === "string" ? /^(proyek|brand):(\d{1,9})$/.exec(sp.ke) : null;
  if (ke) return ke[1] === "proyek" ? { kind: "proyek", projectId: Number(ke[2]) } : { kind: "brand", brandId: Number(ke[2]) };
  if (n(sp.proyek)) return { kind: "proyek", projectId: n(sp.proyek) };
  if (n(sp.brand)) return { kind: "brand", brandId: n(sp.brand) };
  return { kind: "umum" };
}

/** Alamat halaman Asisten untuk konteks ini (tanpa percakapan terpilih). */
export function scopeHref(s: Scope): string {
  return s.kind === "proyek" ? `/asisten?proyek=${s.projectId}` : s.kind === "brand" ? `/asisten?brand=${s.brandId}` : "/asisten";
}

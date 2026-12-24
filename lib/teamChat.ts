// Chat tim: tiga ruang tetap (semua orang, WP Build, Studio Narta). Isi pesan: teks, gambar (lib/teamImages.ts), atau keduanya.
// Pesan baru diambil browser dengan polling singkat (lib/ui/TeamChat.tsx), bukan koneksi terbuka:
// tim kecil, satu proses di server 1 GB, dan tanpa infrastruktur tambahan.
// Pesan lama dari ruang per proyek (scope 'project', ditutup 2026-12-23) tetap tersimpan tetapi tidak bisa dibuka lagi.
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import type { DB } from "./db.ts";
import type { Viewer } from "./access.ts";
import { avatarUrl } from "./avatars.ts";
import { MAX_PINS } from "./config.ts";
import { m } from "./i18n.ts";

export const MAX_TEAM_MESSAGE = 4000;
const PAGE = 100;
const MAX_BACK = 2000;

/** Sama dengan kolom scope di team_messages dan team_images. */
export type RoomKey = "all" | "NRT" | "WPB";
export type Room = { key: RoomKey; label: string; sub: string };
export type TeamMessage = { id: number; authorId: number | null; author: string | null; photo: string | null; mine: boolean; body: string; images: TeamImage[]; recalled: boolean; reply: Quote | null; reactions: Reaction[]; pinned: boolean; day: string; time: string };
/** Cuplikan pesan lain: pesan yang dibalas, atau yang disematkan. `image` = gambar pertamanya. */
export type Quote = { id: number; author: string | null; mine: boolean; body: string; image: { id: number; thumb: boolean } | null; recalled: boolean };
export type Reaction = { emoji: string; name: string; mine: boolean };
/** Keadaan ruang yang ikut di setiap polling. `read` = pesan sampai id ini sudah dibaca semua anggota lain. */
export type RoomState = { rev: number; pins: Quote[]; read: number };
export type Reader = { name: string; photo: string | null; day: string | null; time: string | null };
/** Gambar dalam pesan. thumb = ada versi kecilnya; width/height NULL bila browser pengirim tidak bisa membacanya. */
export type TeamImage = { id: number; name: string; width: number | null; height: number | null; thumb: boolean };
export type RoomSummary = Room & { lastAt: string | null };
/** Jumlah pesan belum dibaca per kunci ruang (hanya ruang yang ada pesan barunya). */
export type Unread = Partial<Record<RoomKey, number>>;

type Who = Viewer & { id: number };

const ROOMS: Room[] = [
  { key: "all", label: m("Semua tim", "Everyone"), sub: m("Studio Narta dan WP Build", "Studio Narta and WP Build") },
  { key: "WPB", label: "WP Build", sub: m("Tim WP Build", "WP Build team") },
  { key: "NRT", label: "Studio Narta", sub: m("Tim Studio Narta", "Studio Narta team") },
];

const sees = (u: Viewer, room: RoomKey) => room === "all" || u.agency === "ALL" || u.agency === room;

/** Ruang dari kuncinya, hanya bila orang ini boleh masuk. null = tidak ada atau tidak boleh. */
export function openRoom(u: Viewer, key: unknown): Room | null {
  return ROOMS.find((r) => r.key === key && sees(u, r.key)) ?? null;
}

/** Anggota ruang @room; sama dengan `sees`. */
const MEMBER = "(@room = 'all' OR u.agency IN ('ALL', @room))";

const MSG_SQL = `SELECT m.id, m.user_id, u.name AS author, u.avatar, m.body, m.recalled_at IS NOT NULL AS recalled, m.reply_to, m.pinned_at IS NOT NULL AS pinned,
    strftime('%Y-%m-%d', m.created_at, '+7 hours') AS day, strftime('%H:%M', m.created_at, '+7 hours') AS time
  FROM team_messages m LEFT JOIN users u ON u.id=m.user_id
  WHERE m.scope=? AND m.project_id IS NULL`;

type Row = { id: number; user_id: number | null; author: string | null; avatar: string | null; body: string; recalled: number; reply_to: number | null; pinned: number; day: string; time: string };
const shape = (me: number) => (r: Row): TeamMessage => ({ id: r.id, authorId: r.user_id, author: r.author, photo: avatarUrl(r.user_id, r.avatar), mine: r.user_id === me, body: r.body, images: [], recalled: r.recalled === 1, reply: null, reactions: [], pinned: r.pinned === 1, day: r.day, time: r.time });

function quotes(conn: DB, me: number, ids: number[]): Map<number, Quote> {
  const rows = conn
    .prepare(
      `SELECT m.id, m.user_id, u.name AS author, substr(m.body, 1, 300) AS body, m.recalled_at IS NOT NULL AS recalled, i.id AS image, i.thumb_key IS NOT NULL AS thumb
       FROM team_messages m LEFT JOIN users u ON u.id=m.user_id
       LEFT JOIN team_images i ON i.id=(SELECT MIN(id) FROM team_images WHERE message_id=m.id)
       WHERE m.id IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify(ids)) as { id: number; user_id: number | null; author: string | null; body: string; recalled: number; image: number | null; thumb: number }[];
  return new Map(rows.map((r) => [r.id, { id: r.id, author: r.author, mine: r.user_id === me, body: r.body, image: r.image === null ? null : { id: r.image, thumb: r.thumb === 1 }, recalled: r.recalled === 1 }]));
}

/** Baris pesan menjadi pesan utuh: gambar, reaksi, dan kutipan yang dibalas. */
function complete(conn: DB, me: number, list: Row[]): TeamMessage[] {
  const messages = list.map(shape(me));
  if (messages.length === 0) return messages;
  const byId = new Map(messages.map((x) => [x.id, x]));
  const replies = list.filter((r) => r.reply_to !== null);
  if (replies.length > 0) {
    const q = quotes(conn, me, replies.map((r) => r.reply_to!));
    for (const r of replies) byId.get(r.id)!.reply = q.get(r.reply_to!) ?? null;
  }
  const reactions = conn
    .prepare("SELECT x.message_id, x.user_id, x.emoji, u.name FROM team_reactions x JOIN users u ON u.id=x.user_id WHERE x.message_id IN (SELECT value FROM json_each(?)) ORDER BY x.created_at, x.user_id")
    .all(JSON.stringify([...byId.keys()])) as { message_id: number; user_id: number; emoji: string; name: string }[];
  for (const r of reactions) byId.get(r.message_id)!.reactions.push({ emoji: r.emoji, name: r.name, mine: r.user_id === me });
  const rows = conn
    .prepare("SELECT id, message_id, name, width, height, thumb_key IS NOT NULL AS thumb FROM team_images WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY id")
    .all(JSON.stringify([...byId.keys()])) as { id: number; message_id: number; name: string; width: number | null; height: number | null; thumb: number }[];
  for (const r of rows) byId.get(r.message_id)!.images.push({ id: r.id, name: r.name, width: r.width, height: r.height, thumb: r.thumb === 1 });
  return messages;
}

/** Pesan terbaru (maks 100), urut lama ke baru; atau, dengan `after`, hanya yang lebih baru dari id itu. */
export function roomMessages(conn: DB, me: number, room: Room, after?: number): TeamMessage[] {
  if (after !== undefined) {
    return complete(conn, me, conn.prepare(`${MSG_SQL} AND m.id > ? ORDER BY m.id LIMIT 200`).all(room.key, after) as Row[]);
  }
  return complete(conn, me, (conn.prepare(`${MSG_SQL} ORDER BY m.id DESC LIMIT ${PAGE}`).all(room.key) as Row[]).reverse());
}

/** Pesan lama dari `id` sampai tepat sebelum `before`, untuk melompat ke pesan yang dibalas atau disematkan. Kosong bila terlalu jauh. */
export function olderMessages(conn: DB, me: number, room: Room, id: number, before: number): TeamMessage[] {
  const rows = conn.prepare(`${MSG_SQL} AND m.id >= ? AND m.id < ? ORDER BY m.id LIMIT ${MAX_BACK + 1}`).all(room.key, id, before) as Row[];
  return rows.length > MAX_BACK ? [] : complete(conn, me, rows);
}

/** Pesan yang berubah sesudah nomor perubahan `rev`, mulai dari pesan `from` (yang pertama di layar). */
export function changedMessages(conn: DB, me: number, room: Room, rev: number, from: number): TeamMessage[] {
  return complete(conn, me, conn.prepare(`${MSG_SQL} AND m.rev > 0 AND m.rev > ? AND m.id >= ? ORDER BY m.id`).all(room.key, rev, from) as Row[]);
}

export function roomState(conn: DB, me: number, room: Room): RoomState {
  const rev = conn.prepare("SELECT COALESCE(MAX(rev), 0) FROM team_messages WHERE scope=? AND rev > 0").pluck().get(room.key) as number;
  const ids = conn.prepare("SELECT id FROM team_messages WHERE scope=? AND pinned_at IS NOT NULL ORDER BY pinned_at DESC, id DESC").pluck().all(room.key) as number[];
  const q = ids.length > 0 ? quotes(conn, me, ids) : null;
  // Yang paling tertinggal menentukan. Akun yang belum pernah membuka ruang ini tidak menahan pesan dari sebelum akunnya dibuat.
  const read = conn
    .prepare(
      `SELECT MIN(COALESCE(r.last_id, (SELECT MAX(id) FROM team_messages WHERE scope=@room AND created_at < u.created_at), 0))
       FROM users u LEFT JOIN team_reads r ON r.user_id=u.id AND r.room=@room WHERE u.id != @me AND ${MEMBER}`,
    )
    .pluck().get({ room: room.key, me }) as number | null;
  return { rev, pins: ids.map((id) => q!.get(id)!), read: read ?? 0 };
}

/** Satu pesan di ruang ini. */
export function teamMessage(conn: DB, me: number, room: Room, id: number): TeamMessage | null {
  const row = conn.prepare(`${MSG_SQL} AND m.id=?`).get(room.key, id) as Row | undefined;
  return row ? complete(conn, me, [row])[0] : null;
}

/**
 * Kirim pesan. `imageIds` = gambar yang sudah diperiksa checkImages (lib/teamImages.ts); pesan dan tautan
 * gambarnya tersimpan bersama atau tidak sama sekali. `replyTo` = pesan yang dibalas.
 */
export function sendTeamMessage(conn: DB, me: number, room: Room, raw: unknown, imageIds: number[] = [], replyTo: number | null = null): { ok: true; message: TeamMessage } | { ok: false; error: string } {
  const body = typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").trim() : "";
  if (!body && imageIds.length === 0) return { ok: false, error: m("Pesan wajib diisi.", "Message is required.") };
  if (body.length > MAX_TEAM_MESSAGE) return { ok: false, error: m(`Pesan terlalu panjang (maksimal ${MAX_TEAM_MESSAGE.toLocaleString("id-ID")} karakter).`, `The message is too long (maximum ${MAX_TEAM_MESSAGE.toLocaleString("en-US")} characters).`) };
  if (replyTo !== null && !conn.prepare("SELECT 1 FROM team_messages WHERE id=? AND scope=? AND recalled_at IS NULL").get(replyTo, room.key)) {
    return { ok: false, error: m("Pesan yang dibalas sudah ditarik.", "The message you are replying to was unsent.") };
  }
  const missing = new Error("gambar tidak cocok");
  const save = conn.transaction((): number => {
    const mid = Number(conn.prepare("INSERT INTO team_messages (scope, user_id, body, reply_to) VALUES (?,?,?,?)").run(room.key, me, body, replyTo).lastInsertRowid);
    const n = conn
      .prepare("UPDATE team_images SET message_id=? WHERE id IN (SELECT value FROM json_each(?)) AND message_id IS NULL AND uploaded_by=? AND scope=?")
      .run(mid, JSON.stringify(imageIds), me, room.key).changes;
    if (n !== imageIds.length) throw missing; // batalkan pesannya juga
    markRead(conn, me, room.key, mid);
    return mid;
  });
  try {
    return { ok: true, message: teamMessage(conn, me, room, save.immediate())! };
  } catch (e) {
    if (e !== missing) throw e;
    return { ok: false, error: m("Gambar tidak ditemukan. Pilih kembali gambarnya.", "Image not found. Select the image again.") };
  }
}

/**
 * Tarik pesan sendiri untuk semua orang. Barisnya tetap ada (tampil sebagai "ditarik"), tetapi isinya langsung dikosongkan
 * dan gambarnya dilepas: tidak bisa dibuka atau dikirim lagi, dan bertanggal lampau supaya sweepUnsentImages membuang
 * objeknya di sapuan berikutnya. null = tidak ada, bukan miliknya, atau ruangnya tertutup baginya. Aman diulang.
 */
export function recallMessage(conn: DB, u: Who, id: number): { message: TeamMessage; images: number } | null {
  return conn.transaction(() => {
    const scope = conn.prepare("SELECT scope FROM team_messages WHERE id=? AND user_id=? AND project_id IS NULL").pluck().get(id, u.id);
    const room = openRoom(u, scope);
    if (!room) return null;
    conn.prepare("UPDATE team_messages SET body='', pinned_at=NULL, recalled_at=datetime('now') WHERE id=? AND recalled_at IS NULL").run(id);
    conn.prepare("DELETE FROM team_reactions WHERE message_id=?").run(id);
    const images = conn.prepare("UPDATE team_images SET message_id=NULL, created_at=datetime('now','-2 days') WHERE message_id=?").run(id).changes;
    touch(conn, room, id);
    return { message: teamMessage(conn, u.id, room, id)!, images };
  }).immediate();
}

/** Beri nomor perubahan baru untuk pesan ini dan balasannya (kutipannya ikut berubah). */
function touch(conn: DB, room: Room, id: number): void {
  conn
    .prepare("UPDATE team_messages SET rev=(SELECT COALESCE(MAX(rev), 0) + 1 FROM team_messages WHERE scope=? AND rev > 0) WHERE id=? OR reply_to=?")
    .run(room.key, id, id);
}

/** Ruang dari satu pesan yang masih ada isinya, hanya bila orang ini boleh masuk. */
function roomOf(conn: DB, u: Viewer, id: number): Room | null {
  return openRoom(u, conn.prepare("SELECT scope FROM team_messages WHERE id=? AND recalled_at IS NULL").pluck().get(id));
}

/** Pasang atau ganti reaksi orang ini; null = lepas. */
export function reactTo(conn: DB, u: Who, id: number, emoji: string | null): { room: Room; message: TeamMessage } | null {
  return conn.transaction(() => {
    const room = roomOf(conn, u, id);
    if (!room) return null;
    if (emoji === null) conn.prepare("DELETE FROM team_reactions WHERE message_id=? AND user_id=?").run(id, u.id);
    else conn.prepare("INSERT INTO team_reactions (message_id, user_id, emoji) VALUES (?,?,?) ON CONFLICT(message_id, user_id) DO UPDATE SET emoji=excluded.emoji").run(id, u.id, emoji);
    touch(conn, room, id);
    return { room, message: teamMessage(conn, u.id, room, id)! };
  }).immediate();
}

/** Sematkan atau lepas satu pesan, berlaku untuk seluruh ruang. Bila sudah penuh, sematan terlama dilepas. */
export function pinMessage(conn: DB, u: Who, id: number, on: boolean): { room: Room; message: TeamMessage } | null {
  return conn.transaction(() => {
    const room = roomOf(conn, u, id);
    if (!room) return null;
    conn.prepare(on ? "UPDATE team_messages SET pinned_at=datetime('now') WHERE id=? AND pinned_at IS NULL" : "UPDATE team_messages SET pinned_at=NULL WHERE id=?").run(id);
    touch(conn, room, id);
    const extra = conn.prepare("SELECT id FROM team_messages WHERE scope=? AND pinned_at IS NOT NULL ORDER BY id=? DESC, pinned_at DESC, id DESC LIMIT -1 OFFSET ?").pluck().all(room.key, id, MAX_PINS) as number[];
    for (const old of extra) {
      conn.prepare("UPDATE team_messages SET pinned_at=NULL WHERE id=?").run(old);
      touch(conn, room, old);
    }
    return { room, message: teamMessage(conn, u.id, room, id)! };
  }).immediate();
}

/** Siapa yang sudah dan belum membaca satu pesan milik orang ini. null = bukan pesannya, atau sudah ditarik. */
export function messageReaders(conn: DB, u: Who, id: number): { read: Reader[]; unread: Reader[] } | null {
  const msg = conn.prepare("SELECT scope, created_at FROM team_messages WHERE id=? AND user_id=? AND recalled_at IS NULL").get(id, u.id) as { scope: string; created_at: string } | undefined;
  const room = openRoom(u, msg?.scope);
  if (!msg || !room) return null;
  const rows = conn
    .prepare(
      `SELECT u.id, u.name, u.avatar, COALESCE(r.last_id, 0) >= @id AS done,
         strftime('%Y-%m-%d', s.read_at, '+7 hours') AS day, strftime('%H:%M', s.read_at, '+7 hours') AS time
       FROM users u LEFT JOIN team_reads r ON r.user_id=u.id AND r.room=@room LEFT JOIN team_seen s ON s.user_id=u.id AND s.message_id=@id
       WHERE u.id != @me AND ${MEMBER} AND (u.created_at <= @at OR r.last_id >= @id) ORDER BY s.read_at DESC, u.name`,
    )
    .all({ id, room: room.key, me: u.id, at: msg.created_at }) as { id: number; name: string; avatar: string | null; done: number; day: string | null; time: string | null }[];
  const list = (done: number) => rows.filter((r) => r.done === done).map((r): Reader => ({ name: r.name, photo: avatarUrl(r.id, r.avatar), day: r.day, time: r.time }));
  return { read: list(1), unread: list(0) };
}

/** Tandai sudah dibaca sampai pesan `lastId` (tidak pernah mundur). */
export function markRead(conn: DB, userId: number, room: RoomKey, lastId: number): void {
  if (!(lastId > 0)) return;
  // Dibatasi pesan yang memang ada: id dari browser tidak boleh menandai pesan yang belum ditulis.
  const last = conn.prepare("SELECT MAX(id) FROM team_messages WHERE scope=? AND id <= ?").pluck().get(room, lastId) as number | null;
  const before = conn.prepare("SELECT last_id FROM team_reads WHERE user_id=? AND room=?").pluck().get(userId, room) as number | undefined;
  if (last === null || (before !== undefined && before >= last)) return; // polling tiap 3 detik: biasanya tidak ada yang baru
  conn.transaction(() => {
    conn
      .prepare(
        `INSERT OR IGNORE INTO team_seen (message_id, user_id) SELECT m.id, u.id FROM team_messages m JOIN users u ON u.id=?
         WHERE m.scope=? AND m.id > ? AND m.id <= ? AND m.user_id IS NOT u.id AND m.created_at >= u.created_at`,
      )
      .run(userId, room, before ?? 0, last);
    conn
      .prepare("INSERT INTO team_reads (user_id, room, last_id) VALUES (?,?,?) ON CONFLICT(user_id, room) DO UPDATE SET last_id=max(last_id, excluded.last_id)")
      .run(userId, room, last);
  })();
}

// Pesan yang belum dibaca orang ini di ruang yang boleh ia lihat. Pesan sendiri dan yang sudah ditarik tidak dihitung; akun baru
// tidak mewarisi riwayat sebelum akunnya dibuat sebagai "belum dibaca".
const UNREAD_SQL = `SELECT m.scope, COUNT(*) AS n
  FROM team_messages m
  JOIN users me ON me.id = ?
  LEFT JOIN team_reads r ON r.user_id = me.id AND r.room = m.scope
  WHERE m.scope IN ('all','NRT','WPB') AND (m.scope = 'all' OR me.agency IN ('ALL', m.scope))
    AND m.recalled_at IS NULL AND (m.user_id IS NULL OR m.user_id != me.id)
    AND (CASE WHEN r.last_id IS NULL THEN m.created_at >= me.created_at ELSE m.id > r.last_id END)
  GROUP BY m.scope`;

export function unreadByRoom(conn: DB, u: Who): Unread {
  const rows = conn.prepare(UNREAD_SQL).all(u.id) as { scope: RoomKey; n: number }[];
  return Object.fromEntries(rows.map((r) => [r.scope, r.n]));
}

/** Daftar ruang yang boleh dibuka orang ini, dengan jam pesan terakhirnya. */
export function listRooms(conn: DB, u: Who): RoomSummary[] {
  const last = conn.prepare("SELECT strftime('%Y-%m-%d %H:%M', MAX(created_at), '+7 hours') FROM team_messages WHERE scope=?").pluck();
  return ROOMS.filter((r) => sees(u, r.key)).map((r) => ({ ...r, lastAt: last.get(r.key) as string | null }));
}

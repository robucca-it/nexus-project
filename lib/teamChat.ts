// Chat tim: tiga ruang tetap (semua orang, WP Build, Studio Narta). Isi pesan: teks, gambar (lib/teamImages.ts), atau keduanya.
// Pesan baru diambil browser dengan polling singkat (lib/ui/TeamChat.tsx), bukan koneksi terbuka:
// tim kecil, satu proses di server 1 GB, dan tanpa infrastruktur tambahan.
// Pesan lama dari ruang per proyek (scope 'project', ditutup 2026-12-23) tetap tersimpan tetapi tidak bisa dibuka lagi.
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import type { DB } from "./db.ts";
import type { Viewer } from "./access.ts";
import { avatarUrl } from "./avatars.ts";
import { m } from "./i18n.ts";

export const MAX_TEAM_MESSAGE = 4000;
const PAGE = 100;

/** Sama dengan kolom scope di team_messages dan team_images. */
export type RoomKey = "all" | "NRT" | "WPB";
export type Room = { key: RoomKey; label: string; sub: string };
export type TeamMessage = { id: number; authorId: number | null; author: string | null; photo: string | null; mine: boolean; body: string; images: TeamImage[]; recalled: boolean; day: string; time: string };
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

const MSG_SQL = `SELECT m.id, m.user_id, u.name AS author, u.avatar, m.body, m.recalled_at IS NOT NULL AS recalled,
    strftime('%Y-%m-%d', m.created_at, '+7 hours') AS day, strftime('%H:%M', m.created_at, '+7 hours') AS time
  FROM team_messages m LEFT JOIN users u ON u.id=m.user_id
  WHERE m.scope=? AND m.project_id IS NULL`;

type Row = { id: number; user_id: number | null; author: string | null; avatar: string | null; body: string; recalled: number; day: string; time: string };
const shape = (me: number) => (r: Row): TeamMessage => ({ id: r.id, authorId: r.user_id, author: r.author, photo: avatarUrl(r.user_id, r.avatar), mine: r.user_id === me, body: r.body, images: [], recalled: r.recalled === 1, day: r.day, time: r.time });

function withImages(conn: DB, messages: TeamMessage[]): TeamMessage[] {
  if (messages.length === 0) return messages;
  const byId = new Map(messages.map((x) => [x.id, x]));
  const rows = conn
    .prepare("SELECT id, message_id, name, width, height, thumb_key IS NOT NULL AS thumb FROM team_images WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY id")
    .all(JSON.stringify([...byId.keys()])) as { id: number; message_id: number; name: string; width: number | null; height: number | null; thumb: number }[];
  for (const r of rows) byId.get(r.message_id)!.images.push({ id: r.id, name: r.name, width: r.width, height: r.height, thumb: r.thumb === 1 });
  return messages;
}

/** Pesan terbaru (maks 100), urut lama ke baru; atau, dengan `after`, hanya yang lebih baru dari id itu. */
export function roomMessages(conn: DB, me: number, room: Room, after?: number): TeamMessage[] {
  if (after !== undefined) {
    return withImages(conn, (conn.prepare(`${MSG_SQL} AND m.id > ? ORDER BY m.id LIMIT 200`).all(room.key, after) as Row[]).map(shape(me)));
  }
  return withImages(conn, (conn.prepare(`${MSG_SQL} ORDER BY m.id DESC LIMIT ${PAGE}`).all(room.key) as Row[]).reverse().map(shape(me)));
}

/** Satu pesan di ruang ini. */
export function teamMessage(conn: DB, me: number, room: Room, id: number): TeamMessage | null {
  const row = conn.prepare(`${MSG_SQL} AND m.id=?`).get(room.key, id) as Row | undefined;
  return row ? withImages(conn, [shape(me)(row)])[0] : null;
}

/**
 * Kirim pesan. `imageIds` = gambar yang sudah diperiksa checkImages (lib/teamImages.ts); pesan dan tautan
 * gambarnya tersimpan bersama atau tidak sama sekali.
 */
export function sendTeamMessage(conn: DB, me: number, room: Room, raw: unknown, imageIds: number[] = []): { ok: true; message: TeamMessage } | { ok: false; error: string } {
  const body = typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").trim() : "";
  if (!body && imageIds.length === 0) return { ok: false, error: m("Pesan wajib diisi.", "Message is required.") };
  if (body.length > MAX_TEAM_MESSAGE) return { ok: false, error: m(`Pesan terlalu panjang (maksimal ${MAX_TEAM_MESSAGE.toLocaleString("id-ID")} karakter).`, `The message is too long (maximum ${MAX_TEAM_MESSAGE.toLocaleString("en-US")} characters).`) };
  const missing = new Error("gambar tidak cocok");
  const save = conn.transaction((): number => {
    const mid = Number(conn.prepare("INSERT INTO team_messages (scope, user_id, body) VALUES (?,?,?)").run(room.key, me, body).lastInsertRowid);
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
    conn.prepare("UPDATE team_messages SET body='', recalled_at=datetime('now') WHERE id=? AND recalled_at IS NULL").run(id);
    const images = conn.prepare("UPDATE team_images SET message_id=NULL, created_at=datetime('now','-2 days') WHERE message_id=?").run(id).changes;
    return { message: teamMessage(conn, u.id, room, id)!, images };
  }).immediate();
}

/** Id pesan yang sudah ditarik di ruang ini sejak pesan `from`: layar yang telanjur menampilkan isinya harus menghapusnya. */
export function recalledSince(conn: DB, room: Room, from: number): number[] {
  return conn.prepare("SELECT id FROM team_messages WHERE scope=? AND project_id IS NULL AND id >= ? AND recalled_at IS NOT NULL ORDER BY id").pluck().all(room.key, from) as number[];
}

/** Tandai sudah dibaca sampai pesan `lastId` (tidak pernah mundur). */
export function markRead(conn: DB, userId: number, room: RoomKey, lastId: number): void {
  if (!(lastId > 0)) return;
  conn
    .prepare("INSERT INTO team_reads (user_id, room, last_id) VALUES (?,?,?) ON CONFLICT(user_id, room) DO UPDATE SET last_id=max(last_id, excluded.last_id)")
    .run(userId, room, lastId);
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

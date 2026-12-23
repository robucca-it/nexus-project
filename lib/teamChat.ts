// Chat tim: ruang bersama, ruang per divisi, dan ruang per proyek. Isi pesan: teks, gambar (lib/teamImages.ts), atau keduanya.
// Pesan baru diambil browser dengan polling singkat (lib/ui/TeamChat.tsx), bukan koneksi terbuka:
// tim kecil, satu proses di server 1 GB, dan tanpa infrastruktur tambahan.
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import type { DB } from "./db.ts";
import type { Viewer } from "./access.ts";
import { avatarUrl } from "./avatars.ts";
import { m } from "./i18n.ts";

export const MAX_TEAM_MESSAGE = 4000;
const PAGE = 100;

export type RoomKey = string;
export type Room = { key: RoomKey; label: string; sub: string; scope: "all" | "NRT" | "WPB" | "project"; projectId: number | null };
export type TeamMessage = { id: number; authorId: number | null; author: string | null; photo: string | null; mine: boolean; body: string; images: TeamImage[]; day: string; time: string };
/** Gambar dalam pesan. thumb = ada versi kecilnya; width/height NULL bila browser pengirim tidak bisa membacanya. */
export type TeamImage = { id: number; name: string; width: number | null; height: number | null; thumb: boolean };
export type RoomSummary = Room & { lastAt: string | null };
/** Jumlah pesan belum dibaca per kunci ruang (hanya ruang yang ada pesan barunya). */
export type Unread = Record<RoomKey, number>;

type Who = Viewer & { id: number };

const FIXED: Room[] = [
  { key: "all", label: m("Semua tim", "Everyone"), sub: m("Studio Narta dan WP Build", "Studio Narta and WP Build"), scope: "all", projectId: null },
  { key: "WPB", label: "WP Build", sub: m("Tim WP Build", "WP Build team"), scope: "WPB", projectId: null },
  { key: "NRT", label: "Studio Narta", sub: m("Tim Studio Narta", "Studio Narta team"), scope: "NRT", projectId: null },
];

/** Kunci ruang dari kolom scope/project_id yang tersimpan di pesan dan gambarnya. */
export const keyOf = (scope: string, projectId: number | null): RoomKey => (scope === "project" ? `p${projectId}` : scope);
const sees = (u: Viewer, agency: string) => u.agency === "ALL" || u.agency === agency;

/** Ruang dari kuncinya, hanya bila orang ini boleh masuk. null = tidak ada atau tidak boleh (tampilkan 404). */
export function openRoom(conn: DB, u: Viewer, key: unknown): Room | null {
  if (typeof key !== "string") return null;
  const fixed = FIXED.find((r) => r.key === key);
  if (fixed) return fixed.scope === "all" || sees(u, fixed.scope) ? fixed : null;
  const model = /^p([1-9]\d{0,9})$/.exec(key);
  if (!model) return null;
  const p = conn
    .prepare("SELECT p.id, p.code, p.title, p.agency FROM projects p WHERE p.id=?")
    .get(Number(model[1])) as { id: number; code: string; title: string; agency: string } | undefined;
  if (!p || !sees(u, p.agency)) return null;
  return { key, label: p.title, sub: m(`Proyek ${p.code}`, `Project ${p.code}`), scope: "project", projectId: p.id };
}

const MSG_SQL = `SELECT m.id, m.user_id, u.name AS author, u.avatar, m.body,
    strftime('%Y-%m-%d', m.created_at, '+7 hours') AS day, strftime('%H:%M', m.created_at, '+7 hours') AS time
  FROM team_messages m LEFT JOIN users u ON u.id=m.user_id
  WHERE m.scope=? AND m.project_id IS ?`;

type Row = { id: number; user_id: number | null; author: string | null; avatar: string | null; body: string; day: string; time: string };
const shape = (me: number) => (r: Row): TeamMessage => ({ id: r.id, authorId: r.user_id, author: r.author, photo: avatarUrl(r.user_id, r.avatar), mine: r.user_id === me, body: r.body, images: [], day: r.day, time: r.time });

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
    return withImages(conn, (conn.prepare(`${MSG_SQL} AND m.id > ? ORDER BY m.id LIMIT 200`).all(room.scope, room.projectId, after) as Row[]).map(shape(me)));
  }
  return withImages(conn, (conn.prepare(`${MSG_SQL} ORDER BY m.id DESC LIMIT ${PAGE}`).all(room.scope, room.projectId) as Row[]).reverse().map(shape(me)));
}

/** Satu pesan di ruang ini. */
export function teamMessage(conn: DB, me: number, room: Room, id: number): TeamMessage | null {
  const row = conn.prepare(`${MSG_SQL} AND m.id=?`).get(room.scope, room.projectId, id) as Row | undefined;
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
    const mid = Number(conn.prepare("INSERT INTO team_messages (scope, project_id, user_id, body) VALUES (?,?,?,?)").run(room.scope, room.projectId, me, body).lastInsertRowid);
    const n = conn
      .prepare("UPDATE team_images SET message_id=? WHERE id IN (SELECT value FROM json_each(?)) AND message_id IS NULL AND uploaded_by=? AND scope=? AND project_id IS ?")
      .run(mid, JSON.stringify(imageIds), me, room.scope, room.projectId).changes;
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

/** Tandai sudah dibaca sampai pesan `lastId` (tidak pernah mundur). */
export function markRead(conn: DB, userId: number, room: RoomKey, lastId: number): void {
  if (!(lastId > 0)) return;
  conn
    .prepare("INSERT INTO team_reads (user_id, room, last_id) VALUES (?,?,?) ON CONFLICT(user_id, room) DO UPDATE SET last_id=max(last_id, excluded.last_id)")
    .run(userId, room, lastId);
}

// Pesan yang belum dibaca orang ini di ruang yang boleh ia lihat. Pesan sendiri tidak dihitung; akun baru
// tidak mewarisi riwayat sebelum akunnya dibuat sebagai "belum dibaca".
const UNREAD_SQL = `SELECT m.scope, m.project_id, COUNT(*) AS n
  FROM team_messages m
  JOIN users me ON me.id = ?
  LEFT JOIN projects p ON p.id = m.project_id
  LEFT JOIN team_reads r ON r.user_id = me.id AND r.room = CASE m.scope WHEN 'project' THEN 'p' || m.project_id ELSE m.scope END
  WHERE (m.user_id IS NULL OR m.user_id != me.id)
    AND (CASE WHEN r.last_id IS NULL THEN m.created_at >= me.created_at ELSE m.id > r.last_id END)
    AND (m.scope = 'all' OR me.agency = 'ALL' OR m.scope = me.agency OR (m.scope = 'project' AND p.agency = me.agency))
  GROUP BY m.scope, m.project_id`;

export function unreadByRoom(conn: DB, u: Who): Unread {
  const rows = conn.prepare(UNREAD_SQL).all(u.id) as { scope: string; project_id: number | null; n: number }[];
  return Object.fromEntries(rows.map((r) => [keyOf(r.scope, r.project_id), r.n]));
}

/**
 * Daftar ruang untuk panel kiri: tiga ruang tetap yang boleh dilihat, lalu ruang proyek yang sudah
 * berisi pesan (terbaru di atas). `current` ikut ditampilkan walau belum ada pesannya.
 */
export function listRooms(conn: DB, u: Who, current: Room | null): RoomSummary[] {
  const last = new Map(
    (conn.prepare("SELECT scope, project_id, strftime('%Y-%m-%d %H:%M', MAX(created_at), '+7 hours') AS at FROM team_messages GROUP BY scope, project_id").all() as { scope: string; project_id: number | null; at: string }[])
      .map((r) => [keyOf(r.scope, r.project_id), r.at]),
  );
  const fixed = FIXED.filter((r) => r.scope === "all" || sees(u, r.scope));
  // Semua proyek yang boleh dilihat: yang ada pesan terbaru di atas, lalu proyek terbaru.
  // Proyek Selesai/Batal disembunyikan selama belum pernah ada pesan.
  const projects = conn
    .prepare(
      `SELECT p.id, p.code, p.title, (SELECT MAX(m.id) FROM team_messages m WHERE m.scope='project' AND m.project_id=p.id) AS last_id
       FROM projects p WHERE (? = 'ALL' OR p.agency = ?)
       AND (p.status NOT IN ('selesai','batal') OR EXISTS (SELECT 1 FROM team_messages m WHERE m.scope='project' AND m.project_id=p.id))
       ORDER BY last_id IS NULL, last_id DESC, p.id DESC LIMIT 100`,
    )
    .all(u.agency, u.agency) as { id: number; code: string; title: string }[];
  const rooms: Room[] = [...fixed, ...projects.map((p) => ({ key: `p${p.id}`, label: p.title, sub: m(`Proyek ${p.code}`, `Project ${p.code}`), scope: "project" as const, projectId: p.id }))];
  if (current && !rooms.some((r) => r.key === current.key)) rooms.push(current);
  return rooms.map((r) => ({ ...r, lastAt: last.get(r.key) ?? null }));
}

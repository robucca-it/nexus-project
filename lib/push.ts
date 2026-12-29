// Notifikasi chat ke perangkat (Web Push): muncul seperti notifikasi aplikasi walau Back Office sedang tertutup.
// Isi pesan dienkripsi untuk perangkat tujuan, jadi Apple/Google hanya meneruskan. Tidak bergantung pada Next.js supaya bisa diuji langsung.
import { createHash } from "node:crypto";
import { generateVAPIDKeys, getVapidHeaders, sendNotification } from "web-push";
import { getSetting, setSetting, type DB } from "./db.ts";
import { m, parseLang, pick, plural } from "./i18n.ts";
import { unreadByRoom, type Room, type RoomKey, type TeamMessage } from "./teamChat.ts";
import type { Viewer } from "./access.ts";

/** Id perangkat ini, supaya keluar akun juga menghentikan notifikasinya. */
export const PUSH_COOKIE = "narta-push";
/** Kontak yang diwajibkan standar VAPID; Apple menolak alamat yang bukan URL atau mailto. */
const SUBJECT = "https://office.studionarta.com";
const KEYS = "push_vapid";
const MAX_DEVICES = 10;
const MAX_BODY = 240;
const HERE_MS = 5_000; // satu putaran polling chat (3 dtk) plus jeda jaringan

export type PushDevice = { endpoint: string; p256dh: string; auth: string };
export type PushPayload = { id: string; title: string; body: string; url: string; room: RoomKey | null; unread: number };
/** Mengirim satu notifikasi; "gone" = perangkat sudah mencabut izinnya. */
export type PushSend = (conn: DB, to: PushDevice, payload: PushPayload) => Promise<"ok" | "gone">;

/** Kunci server, dibuat sekali lalu disimpan di database: menggantinya membatalkan semua langganan. */
function vapid(conn: DB): { publicKey: string; privateKey: string } {
  const saved = getSetting(conn, KEYS);
  if (saved) return JSON.parse(saved);
  const keys = generateVAPIDKeys();
  setSetting(conn, KEYS, JSON.stringify(keys));
  return keys;
}
export const pushPublicKey = (conn: DB) => vapid(conn).publicKey;

// Server mengirim POST ke alamat ini, jadi hanya layanan notifikasi browser yang diterima.
const HOSTS = [/(^|\.)push\.apple\.com$/, /^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
export function isPushEndpoint(raw: string): boolean {
  if (!URL.canParse(raw)) return false;
  const u = new URL(raw);
  return u.protocol === "https:" && u.port === "" && !u.username && !u.password && HOSTS.some((h) => h.test(u.hostname));
}

const idOf = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex");

/** Daftarkan (atau perbarui) perangkat untuk akun ini. Mengembalikan id perangkat. */
export function savePush(conn: DB, userId: number, d: PushDevice, lang: string): string {
  const id = idOf(d.endpoint);
  conn.transaction(() => {
    conn
      .prepare(
        `INSERT INTO push_subs (id, user_id, endpoint, p256dh, auth, lang) VALUES (?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth, lang=excluded.lang, updated_at=datetime('now')`,
      )
      .run(id, userId, d.endpoint, d.p256dh, d.auth, parseLang(lang));
    conn.prepare("DELETE FROM push_subs WHERE user_id=? AND id NOT IN (SELECT id FROM push_subs WHERE user_id=? ORDER BY id=? DESC, updated_at DESC LIMIT ?)").run(userId, userId, id, MAX_DEVICES);
  })();
  return id;
}

export function dropPush(conn: DB, userId: number, id: string): void {
  conn.prepare("DELETE FROM push_subs WHERE id=? AND user_id=?").run(id, userId);
}

// Siapa yang sedang aktif membaca ruang mana. Cukup di memori: satu proses, dan nilainya basi dalam hitungan detik.
const g = globalThis as unknown as { __nartaHere?: Map<string, number> };
const here = (g.__nartaHere ??= new Map());
export const setHere = (userId: number, room: RoomKey, now = Date.now()) => void here.set(`${userId}:${room}`, now);
const isHere = (userId: number, room: RoomKey, now: number) => now - (here.get(`${userId}:${room}`) ?? 0) < HERE_MS;

// Apple meminta token yang sama dipakai minimal satu jam, jadi satu token per layanan disimpan 6 jam (berlaku 12 jam).
const tokens = new Map<string, { header: string; until: number }>();
function authorization(conn: DB, endpoint: string): string {
  const { publicKey, privateKey } = vapid(conn);
  const audience = new URL(endpoint).origin;
  const key = `${audience} ${publicKey}`;
  const now = Date.now();
  const hit = tokens.get(key);
  if (hit && hit.until > now) return hit.header;
  const header = getVapidHeaders(audience, SUBJECT, publicKey, privateKey, "aes128gcm", Math.floor(now / 1000) + 12 * 3600).Authorization;
  tokens.set(key, { header, until: now + 6 * 3600_000 });
  return header;
}

export const sendPush: PushSend = async (conn, to, payload) => {
  try {
    await sendNotification({ endpoint: to.endpoint, keys: { p256dh: to.p256dh, auth: to.auth } }, JSON.stringify(payload), {
      headers: { Authorization: authorization(conn, to.endpoint) }, TTL: 24 * 3600, urgency: "high", timeout: 10_000,
    });
    return "ok";
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return "gone";
    throw e;
  }
};

/** Kabari satu pengguna di semua perangkatnya. Judul dan isi boleh dua bahasa. Kegagalan hanya dicatat. */
export async function notifyUser(conn: DB, userId: number, n: { id: string; title: string; body: string; url: string }, send: PushSend = sendPush): Promise<void> {
  const rows = conn.prepare("SELECT * FROM push_subs WHERE user_id=?").all(userId) as (PushDevice & { id: string; lang: string })[];
  await Promise.all(rows.map(async (r) => {
    const lang = parseLang(r.lang);
    try {
      if ((await send(conn, r, { ...n, title: pick(n.title, lang), body: pick(n.body, lang).slice(0, MAX_BODY), room: null, unread: 0 })) === "gone") dropPush(conn, userId, r.id);
    } catch (e) {
      console.error("[push]", new URL(r.endpoint).host, (e as { statusCode?: number }).statusCode ?? (e as Error).message);
    }
  }));
}

/** Beri tahu semua anggota ruang selain pengirim dan yang sedang aktif membacanya. Kegagalan hanya dicatat: pesannya sudah tersimpan. */
export async function notifyChat(conn: DB, room: Room, msg: TeamMessage, send: PushSend = sendPush, now = Date.now()): Promise<void> {
  const rows = conn
    .prepare(
      `SELECT s.*, u.agency FROM push_subs s JOIN users u ON u.id=s.user_id
       WHERE u.id IS NOT ? AND (?='all' OR u.agency IN ('ALL', ?))`,
    )
    .all(msg.authorId, room.key, room.key) as (PushDevice & { id: string; user_id: number; lang: string; agency: Viewer["agency"] })[];
  const n = msg.images.length;
  const text = msg.body || m(`Mengirim ${n} gambar`, `Sent ${n} ${plural(n, "image")}`);
  await Promise.all(
    rows.filter((r) => !isHere(r.user_id, room.key, now)).map(async (r) => {
      const say = (s: string) => pick(s, parseLang(r.lang));
      const body = say(text);
      const unread = Object.values(unreadByRoom(conn, { id: r.user_id, agency: r.agency })).reduce((a, x) => a + x, 0);
      try {
        const res = await send(conn, r, {
          id: `chat-${msg.id}`, room: room.key, url: `/chat?r=${room.key}`, unread,
          title: `${msg.author ?? "Back Office"} · ${say(room.label)}`,
          body: body.length > MAX_BODY ? `${body.slice(0, MAX_BODY).trimEnd()}…` : body,
        });
        if (res === "gone") dropPush(conn, r.user_id, r.id);
      } catch (e) {
        console.error("[push]", new URL(r.endpoint).host, (e as { statusCode?: number }).statusCode ?? "", (e as { body?: string }).body ?? (e as Error).message);
      }
    }),
  );
}

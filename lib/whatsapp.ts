// Sora lewat WhatsApp. Jembatan WA (wa-bridge/bridge.ts) berjalan sebagai proses anak app (lib/waProcess.ts),
// menerima pesan dari nomor khusus Sora, lalu app menjawabnya (lib/waAnswer.ts).
// Modul ini: menautkan nomor WA ke akun lewat kode, mencari akun pengirim, dan merapikan jawaban
// untuk format WhatsApp. Tanpa Next.js, supaya bisa diuji langsung.
//
// Keamanan: nomor pengirim dijamin oleh WhatsApp, tapi siapa pun bisa mengetik nomor siapa pun di form.
// Karena itu nomor tidak diisi manual; pengguna membuat kode di halaman Akun lalu mengirim kode itu
// DARI WhatsApp-nya sendiri. Kode sekali pakai, berlaku 15 menit.
import crypto from "node:crypto";
import { getSetting, type DB } from "./db.ts";
import type { SessionUser } from "./auth.ts";

export const LINK_CODE_MINUTES = 15;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // tanpa 0/O dan 1/I supaya tidak salah ketik
const CODE_RE = /\bSORA-([A-Z0-9]{6})\b/i;

export type WaLink = { jid: string | null; jid_alt: string | null; code: string | null; code_expires: string | null; chat_id: number | null; linked_at: string | null };

const sqlNow = (d = new Date()) => d.toISOString().replace("T", " ").slice(0, 19);

export function getLink(conn: DB, userId: number): WaLink | null {
  return (conn.prepare("SELECT jid, jid_alt, code, code_expires, chat_id, linked_at FROM wa_links WHERE user_id=?").get(userId) as WaLink | undefined) ?? null;
}

/** Kode baru untuk menautkan WA. Nomor yang sudah terhubung tetap terhubung sampai kode dipakai. */
export function newLinkCode(conn: DB, userId: number, now = new Date()): string {
  const code = Array.from(crypto.randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join("");
  const expires = sqlNow(new Date(now.getTime() + LINK_CODE_MINUTES * 60_000));
  conn
    .prepare(
      `INSERT INTO wa_links (user_id, code, code_expires) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET code=excluded.code, code_expires=excluded.code_expires`,
    )
    .run(userId, code, expires);
  return `SORA-${code}`;
}

/** Putuskan WhatsApp dari akun. Chat Sora-nya tetap ada di web. */
export function unlink(conn: DB, userId: number): void {
  conn.prepare("DELETE FROM wa_links WHERE user_id=?").run(userId);
}

/** Ambil kode tautan dari teks pesan, bila ada. */
export function findLinkCode(text: string): string | null {
  const m = CODE_RE.exec(text);
  return m ? m[1].toUpperCase() : null;
}

/**
 * Tautkan nomor pengirim ke akun pemilik kode. Nomor yang sama dilepas dari akun lain
 * (satu nomor satu akun). Hasil: nama akun, atau null bila kode salah/kedaluwarsa.
 */
export function linkByCode(conn: DB, code: string, jid: string, alt: string | null, now = new Date()): string | null {
  return conn.transaction(() => {
    const row = conn
      .prepare("SELECT w.user_id, u.name FROM wa_links w JOIN users u ON u.id=w.user_id WHERE w.code=? AND w.code_expires > ?")
      .get(code, sqlNow(now)) as { user_id: number; name: string } | undefined;
    if (!row) return null;
    const ids = [jid, alt ?? jid];
    conn.prepare("UPDATE wa_links SET jid=NULL, jid_alt=NULL, chat_id=NULL, linked_at=NULL WHERE user_id<>? AND (jid IN (?,?) OR jid_alt IN (?,?))").run(row.user_id, ...ids, ...ids);
    conn
      .prepare("UPDATE wa_links SET jid=?, jid_alt=?, code=NULL, code_expires=NULL, chat_id=NULL, linked_at=? WHERE user_id=?")
      .run(jid, alt && alt !== jid ? alt : null, sqlNow(now), row.user_id);
    return row.name;
  })();
}

/** Akun pemilik nomor pengirim. WhatsApp bisa memakai nomor (@s.whatsapp.net) atau LID (@lid); dua-duanya dicocokkan. */
export function userForJid(conn: DB, jid: string, alt: string | null): (SessionUser & { chat_id: number | null }) | null {
  const ids = [jid, alt ?? jid];
  return (
    (conn
      .prepare(
        `SELECT u.id, u.name, u.email, u.agency, u.role, u.avatar, w.chat_id FROM wa_links w JOIN users u ON u.id=w.user_id
         WHERE w.jid IN (?,?) OR w.jid_alt IN (?,?)`,
      )
      .get(...ids, ...ids) as (SessionUser & { chat_id: number | null }) | undefined) ?? null
  );
}

export function setWaChat(conn: DB, userId: number, chatId: number | null): void {
  conn.prepare("UPDATE wa_links SET chat_id=? WHERE user_id=?").run(chatId, userId);
}

/** Chat Sora milik orang ini di grup itu; null = belum ada. */
export function groupChat(conn: DB, userId: number, group: string): number | null {
  return (conn.prepare("SELECT chat_id FROM wa_group_chats WHERE user_id=? AND group_jid=?").pluck().get(userId, group) as number | undefined) ?? null;
}

export function setGroupChat(conn: DB, userId: number, group: string, chatId: number | null): void {
  conn.prepare("DELETE FROM wa_group_chats WHERE user_id=? AND group_jid=?").run(userId, group);
  if (chatId !== null) conn.prepare("INSERT INTO wa_group_chats (user_id, group_jid, chat_id) VALUES (?, ?, ?)").run(userId, group, chatId);
}

/** Nomor yang tampil di halaman Akun: dari jid nomor (bukan LID). */
export function linkedNumber(l: Pick<WaLink, "jid" | "jid_alt">): string | null {
  for (const j of [l.jid, l.jid_alt]) {
    const m = j ? /^(\d{6,15})(?::\d+)?@s\.whatsapp\.net$/.exec(j) : null;
    if (m) return `+${m[1]}`;
  }
  return null;
}

/** Pengaturan WhatsApp di tabel settings (diisi oleh lib/waProcess.ts dan halaman Akun super admin). */
export const WA_KEYS = { enabled: "wa_enabled", number: "wa_number", baseUrl: "wa_base_url" } as const;

/** Jembatan diminta menyala (super admin). */
export const waEnabled = (conn: DB) => getSetting(conn, WA_KEYS.enabled) === "1";

/** Nomor Sora dalam digit saja (tersimpan saat jembatan tersambung), untuk tautan wa.me. null = belum pernah tersambung. */
export function soraNumber(conn: DB): string | null {
  const d = (getSetting(conn, WA_KEYS.number) ?? "").replace(/\D/g, "");
  return d.length >= 8 ? d : null;
}

/** Alamat app untuk tautan di balasan WA (mis. https://office.studionarta.com). */
export function waBaseUrl(conn: DB): string | null {
  return getSetting(conn, WA_KEYS.baseUrl) || null;
}

/**
 * Markdown jawaban Sora ke format WhatsApp: **tebal** -> *tebal*, judul -> *judul*,
 * [teks](url) -> teks (url), dan tautan internal (/leads, /projects/3) jadi alamat lengkap.
 */
export function toWhatsApp(md: string, baseUrl: string | null): string {
  const abs = (href: string) => (href.startsWith("/") && baseUrl ? `${baseUrl}${href}` : href);
  return md
    .replace(/^#{1,6}\s+(.+)$/gm, "*$1*")
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/__(.+?)__/g, "_$1_")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t: string, h: string) => `${t} (${abs(h)})`)
    .replace(/(^|[\s(])(\/(?:leads|projects|asisten|persetujuan|tasks|kalender|invoice|petty-cash|brands)(?:[/?][^\s)]*)?)/g, (_, p: string, h: string) => `${p}${abs(h)}`)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

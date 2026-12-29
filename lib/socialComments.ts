// Kotak komentar: komentar yang belum ditangani dari semua akun yang dipasangkan, dibalas tim dari satu tempat.
// AI hanya menyiapkan draf (lib/ai.ts `draftReplies`); yang terbit di platform selalu dikirim orang lewat tombol.
//
// Balasan terbaca publik atas nama klien, jadi tidak boleh terkirim dua kali: komentar diklaim di database sebelum
// memanggil Repliz, permintaannya tidak pernah diulang sendiri, dan jawaban yang tidak jelas diperiksa dulu di Repliz.
import type { Viewer } from "./access.ts";
import { getSetting, setSetting, type DB } from "./db.ts";
import { m, pick } from "./i18n.ts";
import { ReplizError, createRepliz, readKey, type ReplizApi, type ReplizComment } from "./repliz.ts";
import { socialAccounts, type SocialAccount } from "./social.ts";

const MIN = 60_000;
const EVERY_MS = 10 * MIN;
export const COMMENT_GAP_MS = MIN;
const MAX_PAGES = 5;
const KEEP_DAYS = 90;
/** Klaim yang lebih lama dari ini berarti server berhenti saat mengirim: hasilnya dianggap tidak diketahui. */
const STUCK_MS = 2 * MIN;
export const DRAFT_BATCH = 20;
const K_AT = "repliz_comments_at", K_TRY = "repliz_comments_try", K_ERROR = "repliz_comments_error";

const LIMITS: Record<string, number> = { tiktok: 150, instagram: 2200, linkedin: 1250 };
const MAX_BYTES = 4096;
/** Panjang balasan per platform. Batas TikTok dan LinkedIn mengikuti batas komentar yang ditulis Repliz untuk unggahan terjadwal. */
export const replyLimit = (platform: string) => LIMITS[platform] ?? 2000;

export type CommentRow = {
  id: number; account_id: number; author: string; body: string; is_reply: number; post_text: string | null; post_url: string | null; commented_at: string;
  status: "menunggu" | "selesai"; draft: string | null; note: string | null; reply: string | null; reply_state: "mengirim" | "ragu" | "terkirim" | null;
  error: string | null; handled_at: string | null; handler: string | null;
};

// ---------- Pengambilan ----------

/** Ambil komentar yang menunggu. Kegagalan dicatat untuk halaman; komentar yang sudah tersimpan tetap ada. */
export async function syncComments(conn: DB, api: ReplizApi, now = new Date()): Promise<void> {
  setSetting(conn, K_TRY, now.toISOString());
  try {
    const accounts = conn.prepare("SELECT id, repliz_id FROM social_accounts WHERE gone=0 AND (client_id IS NOT NULL OR internal=1)").all() as { id: number; repliz_id: string }[];
    const idOf = new Map(accounts.map((a) => [a.repliz_id, a.id]));
    // Hanya akun yang ikut diambil: komentar akun yang sedang dilepas dari klien tidak boleh dianggap selesai.
    const known = conn.prepare(
      `SELECT c.id, c.repliz_id FROM social_comments c JOIN social_accounts a ON a.id=c.account_id
       WHERE c.status='menunggu' AND a.gone=0 AND (a.client_id IS NOT NULL OR a.internal=1)`,
    ).all() as { id: number; repliz_id: string }[];
    const found: ReplizComment[] = [];
    let more = accounts.length > 0;
    for (let page = 1; more && page <= MAX_PAGES; page++) {
      const r = await api.comments([...idOf.keys()], page);
      found.push(...r.comments);
      more = r.more;
    }
    const add = conn.prepare(
      `INSERT INTO social_comments (account_id, repliz_id, author, body, is_reply, post_text, post_url, commented_at) VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(repliz_id) DO UPDATE SET author=excluded.author, body=excluded.body, post_text=excluded.post_text, post_url=excluded.post_url`,
    );
    // Dibuka kembali di Repliz. Yang ditangani setelah pengambilan ini mulai, sudah dibalas, atau sudah dihapus tetap tertutup.
    const reopen = conn.prepare("UPDATE social_comments SET status='menunggu', handled_by=NULL, handled_at=NULL WHERE repliz_id=? AND status='selesai' AND reply_state IS NULL AND error IS NULL AND handled_at<?");
    const seen = new Set(found.map((c) => c.id));
    // Tidak lagi menunggu di Repliz: sudah dibalas atau diabaikan di sana. Balasan yang tadinya tidak pasti berarti terkirim.
    const close = conn.prepare(
      `UPDATE social_comments SET status='selesai', reply_state=CASE WHEN reply_state IS NULL THEN NULL ELSE 'terkirim' END, error=NULL, handled_at=COALESCE(handled_at, ?)
       WHERE id=? AND status='menunggu' AND (reply_state IS NOT 'mengirim' OR handled_at<?)`,
    );
    const stuck = new Date(now.getTime() - STUCK_MS).toISOString();
    conn.transaction(() => {
      for (const c of found) {
        const account = idOf.get(c.accountId);
        if (!account) continue;
        add.run(account, c.id, c.author, c.text, c.reply ? 1 : 0, c.postText, c.postUrl, c.at);
        reopen.run(c.id, now.toISOString());
      }
      if (!more) for (const k of known) if (!seen.has(k.repliz_id)) close.run(now.toISOString(), k.id, stuck);
      conn.prepare("DELETE FROM social_comments WHERE status='selesai' AND handled_at<?").run(new Date(now.getTime() - KEEP_DAYS * 24 * 60 * MIN).toISOString());
    })();
    setSetting(conn, K_AT, now.toISOString());
    setSetting(conn, K_ERROR, "");
  } catch (e) {
    const known = e instanceof ReplizError;
    setSetting(conn, K_ERROR, known ? e.message : m("Pengambilan komentar gagal.", "The comments update failed."));
    console.error("[komentar] gagal:", known ? pick(e.message, "id") : e);
  }
}

const shared = globalThis as typeof globalThis & { __commentSync?: Promise<void> | null };

/** Ambil sekarang bila sudah waktunya (`gap`), satu kali pada satu waktu. */
export function refreshComments(conn: DB, gap = EVERY_MS, now = new Date()): Promise<void> | null {
  if (shared.__commentSync) return shared.__commentSync;
  const last = Date.parse(getSetting(conn, K_TRY) || "");
  const key = readKey(conn);
  if (!key || (!Number.isNaN(last) && now.getTime() - last < gap)) return null;
  return (shared.__commentSync = syncComments(conn, createRepliz(key), now).finally(() => { shared.__commentSync = null; }));
}

export const commentStatus = (conn: DB) => ({ syncedAt: getSetting(conn, K_AT) || null, error: getSetting(conn, K_ERROR) || null });

// ---------- Untuk halaman ----------

const marks = (n: number) => Array(n).fill("?").join(",");

/** `accounts` harus berasal dari socialAccounts (sudah disaring hak aksesnya). */
export function listComments(conn: DB, accounts: SocialAccount[], status: CommentRow["status"], limit = 50): { rows: CommentRow[]; total: number } {
  if (accounts.length === 0) return { rows: [], total: 0 };
  const ids = accounts.map((a) => a.id);
  const where = `c.status=? AND c.account_id IN (${marks(ids.length)})`;
  return {
    rows: conn.prepare(
      `SELECT c.id, c.account_id, c.author, c.body, c.is_reply, c.post_text, c.post_url, c.commented_at, c.status, c.draft, c.note, c.reply, c.reply_state, c.error, c.handled_at, u.name AS handler
       FROM social_comments c LEFT JOIN users u ON u.id=c.handled_by WHERE ${where} ORDER BY ${status === "menunggu" ? "c.commented_at" : "c.handled_at"} DESC, c.id DESC LIMIT ?`,
    ).all(status, ...ids, limit) as CommentRow[],
    total: conn.prepare(`SELECT COUNT(*) FROM social_comments c WHERE ${where}`).pluck().get(status, ...ids) as number,
  };
}

// ---------- Tindakan tim ----------

type Actor = Viewer & { id: number };
export type CommentResult = { ok: true } | { ok: false; error: string };
const no = (error: string): CommentResult => ({ ok: false, error });
const GONE = m("Komentar tidak ditemukan.", "Comment not found.");
const OFF = m("Repliz belum terhubung.", "Repliz is not connected.");

type Target = { id: number; repliz_id: string; account_id: number; status: string; reply_state: string | null; handled_at: string | null };
/** Komentar yang boleh ditangani pengguna ini, beserta platform akunnya. */
function target(conn: DB, u: Viewer, id: number): (Target & { platform: string }) | null {
  const c = conn.prepare("SELECT id, repliz_id, account_id, status, reply_state, handled_at FROM social_comments WHERE id=?").get(id) as Target | undefined;
  const a = c && socialAccounts(conn, u).find((x) => x.id === c.account_id);
  return a ? { ...c, platform: a.platform } : null;
}

const unclear = (e: ReplizError) => e.status === 0 || e.status >= 500;

export async function sendReply(conn: DB, api: ReplizApi | null, u: Actor, id: number, raw: string | null, now = new Date()): Promise<CommentResult> {
  const c = target(conn, u, id);
  if (!c) return no(GONE);
  if (!api) return no(OFF);
  const text = (raw ?? "").replace(/\r\n?/g, "\n").trim();
  if (!text) return no(m("Isi balasannya terlebih dahulu.", "Enter a reply first."));
  const max = replyLimit(c.platform);
  if ([...text].length > max || Buffer.byteLength(text) > MAX_BYTES) return no(m(`Balasan maksimal ${max} karakter untuk platform ini.`, `Replies can have up to ${max} characters on this platform.`));

  const at = now.toISOString(), stuck = new Date(now.getTime() - STUCK_MS).toISOString();
  const done = conn.prepare("UPDATE social_comments SET status='selesai', reply_state='terkirim', error=NULL WHERE id=?");
  // Pengiriman sebelumnya tidak jelas hasilnya: periksa dulu, supaya balasan yang sudah terbit tidak dikirim lagi.
  if (c.status === "menunggu" && (c.reply_state === "ragu" || (c.reply_state === "mengirim" && c.handled_at! < stuck))) {
    try {
      if (!(await api.commentPending(c.repliz_id))) {
        done.run(c.id);
        return no(m("Balasan sebelumnya ternyata sudah terkirim, jadi yang ini tidak dikirim.", "The previous reply had already been sent, so this one was not sent."));
      }
    } catch (e) {
      if (e instanceof ReplizError) return no(e.message);
      throw e;
    }
  }
  const claimed = conn.prepare(
    `UPDATE social_comments SET reply=?, reply_state='mengirim', error=NULL, handled_by=?, handled_at=?
     WHERE id=? AND status='menunggu' AND (reply_state IS NULL OR reply_state='ragu' OR (reply_state='mengirim' AND handled_at<?))`,
  ).run(text, u.id, at, c.id, stuck).changes === 1;
  if (!claimed) return no(m("Komentar ini sudah ditangani.", "This comment has already been handled."));

  /** Belum terkirim: kembali menunggu, teksnya disimpan sebagai draf supaya tidak perlu ditulis ulang. */
  const release = (error: string) => conn.prepare("UPDATE social_comments SET reply=NULL, reply_state=NULL, draft=?, error=?, handled_by=NULL, handled_at=NULL WHERE id=?").run(text, error, c.id);
  try {
    await api.replyComment(c.repliz_id, text);
    done.run(c.id);
    return { ok: true };
  } catch (e) {
    if (!(e instanceof ReplizError)) {
      release(m("Balasan gagal dikirim.", "The reply could not be sent."));
      throw e;
    }
    if (unclear(e)) {
      const sent = await api.commentPending(c.repliz_id).then((p) => !p, () => false);
      if (sent) {
        done.run(c.id);
        return { ok: true };
      }
      const error = m("Belum pasti terkirim karena Repliz tidak menjawab. Periksa unggahannya sebelum mengirim ulang.", "Repliz did not respond, so it is unclear whether this was sent. Check the post before sending again.");
      conn.prepare("UPDATE social_comments SET reply_state='ragu', draft=?, error=? WHERE id=?").run(text, error, c.id);
      return no(error);
    }
    if (e.status === 404) {
      conn.prepare("UPDATE social_comments SET status='selesai', reply=NULL, reply_state=NULL, error=? WHERE id=?").run(m("Komentar sudah dihapus.", "The comment was deleted."), c.id);
      return no(m("Komentar ini sudah dihapus dari platformnya.", "This comment was deleted from the platform."));
    }
    release(e.message);
    return no(e.message);
  }
}

/** Selesai tanpa balasan, atau buka kembali. Hanya status; tidak ada yang terbit di platform. */
export async function setHandled(conn: DB, api: ReplizApi | null, u: Actor, id: number, handled: boolean, now = new Date()): Promise<CommentResult> {
  const c = target(conn, u, id);
  if (!c) return no(GONE);
  if (!api) return no(OFF);
  if (c.reply_state === "mengirim" || c.reply_state === "terkirim") return no(m("Komentar ini sudah dibalas.", "This comment has already been replied to."));
  try {
    await api.setComment(c.repliz_id, handled ? "resolved" : "pending");
  } catch (e) {
    // Sudah dihapus dari platform: tetap boleh ditutup di sini.
    if (!(e instanceof ReplizError)) throw e;
    if (!(handled && e.status === 404)) return no(e.message);
  }
  conn.prepare("UPDATE social_comments SET status=?, reply=NULL, reply_state=NULL, error=NULL, handled_by=?, handled_at=? WHERE id=? AND reply_state IS NOT 'mengirim'")
    .run(handled ? "selesai" : "menunggu", handled ? u.id : null, handled ? now.toISOString() : null, c.id);
  return { ok: true };
}

// ---------- Draf AI ----------

export type DraftItem = { id: number; platform: string; max: number; author: string; body: string; post: string | null; reply: boolean };

/** Komentar menunggu yang belum punya draf, untuk satu klien (null = akun internal): konteks antarklien tidak boleh tercampur. */
export function draftItems(conn: DB, accounts: SocialAccount[], clientId: number | null): DraftItem[] {
  const own = accounts.filter((a) => a.clientId === clientId);
  if (own.length === 0) return [];
  const platform = new Map(own.map((a) => [a.id, a.platform]));
  return (conn.prepare(
    `SELECT id, account_id, author, body, post_text, is_reply FROM social_comments
     WHERE status='menunggu' AND draft IS NULL AND note IS NULL AND reply_state IS NULL AND body<>'' AND account_id IN (${marks(own.length)}) ORDER BY commented_at DESC, id DESC LIMIT ?`,
  ).all(...own.map((a) => a.id), DRAFT_BATCH) as { id: number; account_id: number; author: string; body: string; post_text: string | null; is_reply: number }[])
    .map((c) => ({ id: c.id, platform: platform.get(c.account_id)!, max: replyLimit(platform.get(c.account_id)!), author: c.author, body: c.body, post: c.post_text, reply: c.is_reply === 1 }));
}

/** Simpan draf; id di luar yang diminta diabaikan. Mengembalikan banyaknya draf dan catatan. */
export function saveDrafts(conn: DB, items: DraftItem[], out: { id: number; reply: string | null; note: string | null }[]): { drafts: number; notes: number } {
  const asked = new Map(items.map((i) => [i.id, i]));
  const save = conn.prepare("UPDATE social_comments SET draft=?, note=? WHERE id=? AND status='menunggu' AND draft IS NULL AND note IS NULL");
  let drafts = 0, notes = 0;
  conn.transaction(() => {
    for (const r of out) {
      const it = asked.get(r.id);
      if (!it) continue;
      const reply = [...(r.reply?.trim() ?? "")].slice(0, it.max).join("") || null, note = r.note?.trim().slice(0, 300) || null;
      if ((!reply && !note) || save.run(reply, note, r.id).changes === 0) continue;
      if (reply) drafts++; else notes++;
    }
  })();
  return { drafts, notes };
}

// Unggahan terjadwal: konten yang sudah disetujui dilepas admin lewat tombol Jadwalkan, lalu server ini
// menitipkannya ke Repliz beberapa menit sebelum jam tayang. Tidak bergantung pada Next.js.
//
// Yang dijaga:
//   1. Yang tayang persis yang dilihat admin saat menekan Jadwalkan. Caption, visual, tanggal, atau status konten
//      yang berubah setelahnya membatalkan jadwal (fingerprint), dari jalur mana pun perubahannya datang.
//   2. Tidak pernah tayang dua kali. Jadwal diklaim di database sebelum memanggil Repliz, dan jawaban yang tidak
//      jelas (jaringan putus, 5xx, server mati di tengah jalan) selalu diperiksa di daftar Repliz sebelum dikirim lagi.
//   3. Tidak pernah tayang terlambat diam-diam. Bila server mati melewati jam tayang, jadwal dinyatakan gagal.
//   4. Visual hanya terbuka untuk umum lewat tautan acak, dan hanya selama Repliz memegang jadwalnya.
import crypto from "node:crypto";
import sharp from "sharp";
import { canAccess, type Viewer } from "./access.ts";
import { normalizeHashtags } from "./content.ts";
import type { DB } from "./db.ts";
import { attachmentsFor } from "./files.ts";
import { m, pick } from "./i18n.ts";
import { queued } from "./markImage.ts";
import { notifyUser, type PushSend } from "./push.ts";
import { ReplizError, createRepliz, readKey, type ReplizApi, type ReplizSchedule, type ScheduleType } from "./repliz.ts";
import { plansSchedule, socialAccounts, socialStatus, type SocialAccount } from "./social.ts";
import { StoreError, type ObjectStore } from "./storage.ts";
import { fmtBytes, isClock, isIsoDate } from "./util.ts";

const MIN = 60_000;
const MB = 1024 * 1024;
/** Dititipkan ke Repliz sesaat sebelum tayang: sampai saat itu pembatalan cukup di sini. */
const LEAD_MS = 5 * MIN;
/** Jarak minimal dari sekarang saat menjadwalkan. */
export const MIN_AHEAD_MS = 10 * MIN;
const MISSED_MS = 60 * MIN;
/** Jawaban tidak jelas diperiksa setelah Repliz sempat mencatat jadwalnya. */
const SETTLE_MS = 2 * MIN;
const MAX_ATTEMPTS = 3;
const GIVE_UP_MS = 6 * 60 * MIN;
const MAX_TEXT = 2200, MAX_TAGS = 30;
const MAX_SOURCE_IMAGE = 60 * MB;

export const ACTIVE = ["terjadwal", "mengirim", "dikirim"] as const;
const IS_ACTIVE = "status IN ('terjadwal','mengirim','dikirim')";
export type ScheduleStatus = (typeof ACTIVE)[number] | "terbit" | "gagal" | "batal";

/** Yang boleh menjadwalkan dan membatalkan: admin divisi Studio Narta dan super admin. */
export const mayPublish = (u: Viewer & { role: string }) => u.role === "admin" && canAccess(u, "NRT");

/** Platform Repliz untuk platform konten; null = belum didukung. */
export const networkOf = (platform: string): "instagram" | "tiktok" | null => (/^instagram/i.test(platform) ? "instagram" : /^tiktok/i.test(platform) ? "tiktok" : null);

// ---------- Isi unggahan ----------

type Content = { id: number; project_id: number; client_id: number; platform: string; idea: string; caption: string | null; hashtags: string | null; status: string; publish_date: string; publish_time: string | null };
type Source = { id: number; name: string; mime: string; size_bytes: number };

const contentOf = (conn: DB, id: number) =>
  conn.prepare(
    "SELECT c.id, c.project_id, p.client_id, c.platform, c.idea, c.caption, c.hashtags, c.status, c.publish_date, c.publish_time FROM content_items c JOIN projects p ON p.id=c.project_id WHERE c.id=? AND p.agency='NRT'",
  ).get(id) as Content | undefined;

/** Teks yang tayang: sama dengan yang disetujui klien di halaman pratinjau (caption lalu hashtag). */
export function postText(c: { caption: string | null; hashtags: string | null }): string {
  const caption = (c.caption ?? "").replace(/\r\n?/g, "\n").trim();
  return [caption, normalizeHashtags((c.hashtags ?? "").split(/[\s,]+/)).join(" ")].filter(Boolean).join("\n\n");
}

// Jam hanya ikut bila terisi, supaya jadwal yang dibuat sebelum kolom jam ada tetap cocok.
const fingerprint = (c: Content, files: Source[]) =>
  crypto.createHash("sha256").update(JSON.stringify([c.platform, postText(c), files.map((f) => f.id), c.publish_date, ...(c.publish_time ? [c.publish_time] : [])])).digest("hex");

const kindOf = (mime: string): "image" | "video" | null => (/^image\/(jpeg|png|webp)$/.test(mime) ? "image" : /^video\/(mp4|quicktime)$/.test(mime) ? "video" : null);

export type PostPlan = { ok: true; type: ScheduleType; images: number; videos: number; text: string } | { ok: false; error: string };

/** Bentuk unggahan dari platform dan lampirannya, atau alasan kenapa belum bisa diunggah. */
export function planPost(c: { platform: string; caption: string | null; hashtags: string | null }, files: Source[]): PostPlan {
  const no = (error: string): PostPlan => ({ ok: false, error });
  const net = networkOf(c.platform);
  if (!net) return no(m("Platform ini belum didukung.", "This platform is not supported yet."));
  if (files.length === 0) return no(m("Lampirkan visual terlebih dahulu.", "Attach a visual first."));
  const odd = files.find((f) => !kindOf(f.mime));
  if (odd) return no(m(`"${odd.name}" tidak dapat diunggah. Gunakan JPG, PNG, WebP, MP4, atau MOV.`, `"${odd.name}" cannot be published. Use JPG, PNG, WebP, MP4, or MOV.`));
  const images = files.filter((f) => kindOf(f.mime) === "image").length;
  const videos = files.length - images;
  const story = /story/i.test(c.platform), reels = /reels/i.test(c.platform);
  // Story tidak punya caption: teksnya tidak dikirim.
  const text = story ? "" : postText(c);

  if (reels && (videos !== 1 || images > 0)) return no(m("Reels memerlukan tepat satu video.", "Reels require exactly one video."));
  if (story && files.length !== 1) return no(m("Story memerlukan tepat satu gambar atau video.", "Stories require exactly one image or video."));
  if (net === "tiktok" && videos > 0 && files.length > 1) return no(m("TikTok menerima satu video, atau beberapa gambar tanpa video.", "TikTok accepts one video, or several images without video."));
  const max = net === "tiktok" ? 35 : 20;
  if (files.length > max) return no(m(`Carousel maksimal ${max} lampiran.`, `Carousels can have up to ${max} attachments.`));

  const limit = net === "tiktok" ? 1024 * MB : story ? 100 * MB : 300 * MB;
  const big = files.find((f) => f.size_bytes > (kindOf(f.mime) === "video" ? limit : MAX_SOURCE_IMAGE));
  if (big) return no(m(`"${big.name}" melebihi batas ${fmtBytes(kindOf(big.mime) === "video" ? limit : MAX_SOURCE_IMAGE)}.`, `"${big.name}" exceeds the ${fmtBytes(kindOf(big.mime) === "video" ? limit : MAX_SOURCE_IMAGE, "en-US")} limit.`));

  const length = [...text].length;
  if (length > MAX_TEXT) return no(m(`Caption dan hashtag ${length} karakter, maksimal ${MAX_TEXT}.`, `The caption and hashtags are ${length} characters; the maximum is ${MAX_TEXT}.`));
  if ((text.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > MAX_TAGS) return no(m(`Hashtag maksimal ${MAX_TAGS}, termasuk yang ada di caption.`, `Use up to ${MAX_TAGS} hashtags, including those in the caption.`));
  return { ok: true, type: story ? "story" : files.length > 1 ? "album" : videos ? (reels ? "reel" : "video") : "image", images, videos, text };
}

/** Akun yang bisa dipakai konten proyek ini: terpasang ke klien proyek dan platformnya cocok. */
export function accountsFor(accounts: SocialAccount[], clientId: number, platform: string): SocialAccount[] {
  const net = networkOf(platform);
  return accounts.filter((a) => a.clientId === clientId && a.platform === net);
}

// ---------- Visual ----------

type Media = { type: "image" | "video"; key: string; ext: "jpg" | "mp4" | "mov"; copy: boolean };
const MIMES = { jpg: "image/jpeg", mp4: "video/mp4", mov: "video/quicktime" } as const;

/** Instagram dan TikTok hanya menerima JPEG/WebP, jadi gambar disalin sebagai JPEG dengan ukuran yang mereka pakai. */
async function toJpeg(bytes: Uint8Array, name: string, c: { platform: string }): Promise<Buffer> {
  const tiktok = networkOf(c.platform) === "tiktok";
  let out: { data: Buffer; info: { width: number; height: number } };
  try {
    out = await queued(() => sharp(bytes, { limitInputPixels: 60_000_000 }).rotate().resize(tiktok ? 1080 : 1440, tiktok ? 1920 : 2560, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#fff" }).toColourspace("srgb").jpeg({ quality: 92 }).toBuffer({ resolveWithObject: true }));
  } catch {
    throw new Problem(m(`"${name}" tidak dapat dibaca.`, `"${name}" could not be read.`));
  }
  const ratio = out.info.width / out.info.height;
  // Batas API Instagram untuk feed; toleransi 1% untuk pembulatan piksel.
  if (/feed/i.test(c.platform) && (ratio < 0.8 * 0.99 || ratio > 1.91 * 1.01))
    throw new Problem(m(`Rasio "${name}" tidak diterima Instagram Feed. Gunakan antara 4:5 dan 1.91:1.`, `Instagram Feed does not accept the aspect ratio of "${name}". Use between 4:5 and 1.91:1.`));
  return out.data;
}

class Problem extends Error {}

/** Buang salinan visual. Kegagalan hanya dicatat; `sweepMedia` mencobanya lagi. */
async function dropCopies(store: ObjectStore, media: Media[]): Promise<boolean> {
  try {
    for (const x of media) if (x.copy) await store.remove(x.key);
    return true;
  } catch (e) {
    console.error("[jadwal unggah] salinan visual belum terhapus:", e);
    return false;
  }
}

// ---------- Menjadwalkan dan membatalkan ----------

export type Result = { ok: true } | { ok: false; error: string };
const no = (error: string): { ok: false; error: string } => ({ ok: false, error });
type Actor = Viewer & { id: number; role: string };

/** Jam tayang WIB menjadi ISO UTC, atau null bila tidak sah. */
export function publishAt(date: string | null, time: string | null): string | null {
  if (!date || !time || !isIsoDate(date) || !isClock(time)) return null;
  return new Date(`${date}T${time}:00+07:00`).toISOString();
}

export async function schedulePost(
  conn: DB, store: ObjectStore | null, u: Actor,
  p: { contentId: number; accountId: number; date: string | null; time: string | null; origin: string }, now = new Date(),
): Promise<Result> {
  if (!mayPublish(u)) return no(m("Hanya admin yang dapat menjadwalkan unggahan.", "Only admins can schedule posts."));
  const status = socialStatus(conn);
  if (!status.connected) return no(m("Repliz belum terhubung.", "Repliz is not connected."));
  if (!plansSchedule(status.plan)) return no(m("Unggahan terjadwal memerlukan paket Repliz Premium atau Gold.", "Scheduled posts require the Repliz Premium or Gold plan."));
  if (!store) return no(m("Penyimpanan belum aktif.", "Storage is not enabled."));
  const read = () => {
    const c = contentOf(conn, p.contentId);
    return c && { c, files: attachmentsFor(conn, c.project_id, [c.id]).get(c.id) ?? [] };
  };
  const first = read();
  if (!first) return no(m("Konten tidak ditemukan.", "Content not found."));
  const { c, files } = first;
  if (c.status !== "disetujui") return no(m("Konten belum disetujui.", "This content has not been approved."));
  const at = publishAt(p.date, p.time);
  if (!at) return no(m("Isi tanggal dan jam tayang.", "Enter the publish date and time."));
  if (Date.parse(at) < now.getTime() + MIN_AHEAD_MS) return no(m("Jam tayang minimal 10 menit dari sekarang.", "The publish time must be at least 10 minutes from now."));
  const account = accountsFor(socialAccounts(conn, u), c.client_id, c.platform).find((a) => a.id === p.accountId);
  if (!account) return no(m("Akun tidak tersedia untuk klien ini.", "This account is not available for this client."));
  if (!account.connected) return no(m("Akun ini terputus. Hubungkan ulang di Repliz.", "This account is disconnected. Reconnect it in Repliz."));
  const plan = planPost(c, files);
  if (!plan.ok) return plan;
  const busy = m("Konten ini sudah dijadwalkan.", "This content is already scheduled.");
  const active = conn.prepare(`SELECT 1 FROM social_schedules WHERE content_id=? AND ${IS_ACTIVE}`);
  // Jadwal yang sudah batal karena kontennya diubah tetapi belum diproses tugas latar tidak boleh menghalangi.
  expire(conn, c.id);
  if (active.get(c.id)) return no(busy);

  const token = crypto.randomBytes(16).toString("hex");
  const media: Media[] = [];
  try {
    const keyOf = conn.prepare("SELECT object_key FROM files WHERE id=?").pluck();
    for (const [i, f] of files.entries()) {
      const key = keyOf.get(f.id) as string | undefined;
      if (kindOf(f.mime) === "video") {
        if (!key || !(await store.head(key))) throw new Problem(m(`"${f.name}" tidak ditemukan di penyimpanan.`, `"${f.name}" was not found in storage.`));
        media.push({ type: "video", key, ext: f.mime === "video/quicktime" ? "mov" : "mp4", copy: false });
        continue;
      }
      const bytes = key ? await store.get(key) : null;
      if (!bytes) throw new Problem(m(`"${f.name}" tidak ditemukan di penyimpanan.`, `"${f.name}" was not found in storage.`));
      const jpeg = await toJpeg(bytes, f.name, c);
      const copy: Media = { type: "image", key: `social/${token}-${i + 1}`, ext: "jpg", copy: true };
      media.push(copy);
      await store.put(copy.key, jpeg, { mime: "image/jpeg", filename: `${i + 1}.jpg` });
    }
    const saved = conn.transaction((): Result => {
      // Menyiapkan gambar butuh beberapa detik: pastikan tidak ada yang berubah sementara itu.
      const again = read();
      if (!again || again.c.status !== "disetujui" || fingerprint(again.c, again.files) !== fingerprint(c, files)) return no(m("Konten baru saja diubah. Periksa kembali, lalu jadwalkan ulang.", "This content was just changed. Review it and schedule again."));
      if (active.get(c.id)) return no(busy);
      conn.prepare("UPDATE content_items SET publish_date=?, publish_time=? WHERE id=?").run(p.date, p.time, c.id);
      conn.prepare(
        "INSERT INTO social_schedules (content_id, account_id, idea, publish_at, type, body, media, token, origin, fingerprint, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      ).run(c.id, account.id, c.idea, at, plan.type, plan.text, JSON.stringify(media), token, p.origin, fingerprint({ ...c, publish_date: p.date!, publish_time: p.time }, files), u.id);
      return { ok: true };
    })();
    if (!saved.ok) await dropCopies(store, media);
    return saved;
  } catch (e) {
    await dropCopies(store, media);
    if (e instanceof Problem || e instanceof StoreError) return no(e.message);
    throw e;
  }
}

type Row = {
  id: number; content_id: number | null; account_id: number; idea: string; publish_at: string; type: ScheduleType; body: string; media: string; token: string; origin: string;
  fingerprint: string; status: ScheduleStatus; attempts: number; sent_at: string | null; repliz_id: string | null; post_url: string | null; error: string | null; created_by: number | null;
};

export const CHANGED = m("Konten diubah setelah dijadwalkan.", "The content was changed after it was scheduled.");

/** Alasan jadwal tidak boleh dilanjutkan, atau null bila masih persis seperti saat dijadwalkan. */
function staleReason(conn: DB, r: Row): string | null {
  const c = r.content_id === null ? undefined : contentOf(conn, r.content_id);
  if (!c) return m("Konten telah dihapus.", "The content was deleted.");
  if (c.status !== "disetujui") return m("Status konten bukan lagi Disetujui.", "The content is no longer approved.");
  if (fingerprint(c, attachmentsFor(conn, c.project_id, [c.id]).get(c.id) ?? []) !== r.fingerprint) return CHANGED;
  const a = conn.prepare("SELECT client_id, gone FROM social_accounts WHERE id=?").get(r.account_id) as { client_id: number | null; gone: number };
  if (a.gone || a.client_id !== c.client_id) return m("Akun tidak lagi dipasangkan dengan klien ini.", "The account is no longer paired with this client.");
  return null;
}

/** Pindah ke status akhir, hanya dari status yang diharapkan, supaya dua proses tidak saling menimpa. */
const finish = (conn: DB, r: Row, status: "terbit" | "gagal" | "batal", error: string | null, postUrl: string | null = null): boolean =>
  conn.prepare("UPDATE social_schedules SET status=?, error=?, post_url=? WHERE id=? AND status=?").run(status, error, postUrl, r.id, r.status).changes === 1;

/** Batalkan jadwal yang kontennya sudah berubah dan belum dititipkan ke Repliz. */
function expire(conn: DB, contentId?: number): Row[] {
  const rows = conn.prepare(`SELECT * FROM social_schedules WHERE status='terjadwal' ${contentId ? "AND content_id=?" : ""}`).all(...(contentId ? [contentId] : [])) as Row[];
  return rows.flatMap((r) => {
    const why = staleReason(conn, r);
    return why && finish(conn, r, "batal", why) ? [{ ...r, status: "batal" as const, error: why }] : [];
  });
}

export async function cancelPost(conn: DB, api: ReplizApi | null, u: Actor, contentId: number): Promise<Result> {
  if (!mayPublish(u)) return no(m("Hanya admin yang dapat membatalkan jadwal.", "Only admins can cancel a schedule."));
  const r = contentOf(conn, contentId) && (conn.prepare(`SELECT * FROM social_schedules WHERE content_id=? AND ${IS_ACTIVE}`).get(contentId) as Row | undefined);
  if (!r) return no(m("Jadwal sudah tidak aktif.", "This schedule is no longer active."));
  if (r.status === "terjadwal") return finish(conn, r, "batal", null) ? { ok: true } : cancelPost(conn, api, u, contentId);
  if (r.status === "mengirim") return no(m("Unggahan sedang dikirim ke Repliz. Coba lagi dalam beberapa menit.", "This post is being sent to Repliz. Try again in a few minutes."));
  if (!api) return no(m("Repliz belum terhubung.", "Repliz is not connected."));
  try {
    return (await withdraw(conn, api, r, null)) ? { ok: true } : no(m("Unggahan sudah diproses dan tidak dapat dibatalkan.", "This post has already been processed and cannot be cancelled."));
  } catch (e) {
    if (e instanceof ReplizError) return no(e.message);
    throw e;
  }
}

/** Tarik kembali jadwal yang sudah dititipkan. false = Repliz sudah memprosesnya, dan hasilnya dicatat bila sudah ada. */
async function withdraw(conn: DB, api: ReplizApi, r: Row, why: string | null): Promise<boolean> {
  const s = await lookup(api, r);
  if (s && s.status !== "pending") {
    settle(conn, r, s);
    return false;
  }
  if (s) await api.deleteSchedule(s.id);
  return finish(conn, r, "batal", why);
}

const lookup = async (api: ReplizApi, r: Row): Promise<ReplizSchedule | null> => {
  try {
    return await api.schedule(r.repliz_id!);
  } catch (e) {
    if (e instanceof ReplizError && e.status === 404) return null;
    throw e;
  }
};

/** Catat hasil akhir dari Repliz. false = belum ada hasil. */
function settle(conn: DB, r: Row, s: ReplizSchedule): boolean {
  if (s.status === "success") {
    conn.transaction(() => {
      if (finish(conn, r, "terbit", null, s.postUrl)) conn.prepare("UPDATE content_items SET status='terbit' WHERE id=? AND status='disetujui'").run(r.content_id);
    })();
    return true;
  }
  if (s.status === "error") return finish(conn, r, "gagal", s.error ?? m("Platform menolak unggahan ini.", "The platform rejected this post."));
  return false;
}

// ---------- Tugas latar ----------

const mediaOf = (r: Pick<Row, "media">) => JSON.parse(r.media) as Media[];

async function dispatch(conn: DB, api: ReplizApi, r: Row, now: Date): Promise<void> {
  // Diklaim lebih dulu: bila server mati setelah ini, putaran berikutnya memeriksa Repliz sebelum mengirim lagi.
  if (conn.prepare("UPDATE social_schedules SET status='mengirim', attempts=attempts+1, sent_at=? WHERE id=? AND status='terjadwal'").run(now.toISOString(), r.id).changes !== 1) return;
  const mine: Row = { ...r, status: "mengirim" };
  const account = conn.prepare("SELECT repliz_id, platform FROM social_accounts WHERE id=?").get(r.account_id) as { repliz_id: string; platform: string };
  try {
    const id = await api.createSchedule({
      accountId: account.repliz_id,
      // Tanpa ini Reels hanya muncul di tab Reels, tidak di grid profil.
      ...(account.platform === "instagram" && (r.type === "video" || r.type === "reel") ? { additionalInfo: { isShareToFeed: true } } : {}),
      type: r.type, description: r.body, scheduleAt: r.publish_at,
      medias: mediaOf(r).map((x, i) => ({ type: x.type, url: `${r.origin}/api/unggahan/${r.token}/${i + 1}.${x.ext}` })),
    });
    adopt(conn, r.id, id);
  } catch (e) {
    if (!(e instanceof ReplizError)) throw e;
    if (e.status === 429) conn.prepare("UPDATE social_schedules SET status='terjadwal', attempts=attempts-1 WHERE id=? AND status='mengirim'").run(r.id);
    else if (e.status >= 400 && e.status < 500) finish(conn, mine, "gagal", e.message);
    else console.error("[jadwal unggah] jawaban Repliz tidak jelas, akan diperiksa:", pick(e.message, "id"));
  }
}

const adopt = (conn: DB, id: number, replizId: string) =>
  conn.prepare("UPDATE social_schedules SET status='dikirim', repliz_id=? WHERE id=? AND status='mengirim'").run(replizId, id);

const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
const UNSURE = m("Repliz tidak memberi kepastian. Periksa di Repliz sebelum menjadwalkan ulang.", "Repliz did not confirm this post. Check in Repliz before scheduling again.");

/** Jadwal yang jawabannya tidak jelas: cari di Repliz. Dikirim ulang hanya bila terbukti tidak ada di sana. */
async function reconcile(conn: DB, api: ReplizApi, r: Row, now: Date): Promise<void> {
  if (now.getTime() - Date.parse(r.sent_at!) < SETTLE_MS) return;
  const at = Date.parse(r.publish_at);
  const accountId = conn.prepare("SELECT repliz_id FROM social_accounts WHERE id=?").pluck().get(r.account_id) as string;
  let found: ReplizSchedule[];
  try {
    found = await api.schedules(accountId, new Date(at - MIN).toISOString(), new Date(at + MIN).toISOString());
  } catch (e) {
    if (!(e instanceof ReplizError)) throw e;
    if (now.getTime() > at + MISSED_MS) finish(conn, r, "gagal", UNSURE);
    return;
  }
  const known = conn.prepare("SELECT 1 FROM social_schedules WHERE repliz_id=?");
  const free = found.filter((s) => !known.get(s.id));
  const hit = free.find((s) => same(s.description, r.body));
  if (hit) adopt(conn, r.id, hit.id);
  // Ada unggahan lain di akun dan menit yang sama: bisa jadi ini juga, jadi jangan ambil risiko tayang dua kali.
  else if (free.length > 0 || r.attempts >= MAX_ATTEMPTS) finish(conn, r, "gagal", UNSURE);
  else conn.prepare("UPDATE social_schedules SET status='terjadwal' WHERE id=? AND status='mengirim'").run(r.id);
}

async function follow(conn: DB, api: ReplizApi, r: Row, now: Date): Promise<void> {
  if (now.getTime() < Date.parse(r.publish_at)) {
    const why = staleReason(conn, r);
    if (why) await withdraw(conn, api, r, why);
    return;
  }
  const s = await lookup(api, r);
  if (s) settle(conn, r, s);
  else finish(conn, r, "batal", m("Jadwal dihapus di Repliz.", "The schedule was deleted in Repliz."));
}

/** Satu putaran: batalkan yang berubah, periksa yang berjalan, titipkan yang sudah waktunya, bersihkan salinan visual. */
export async function runSchedules(conn: DB, store: ObjectStore | null, api: ReplizApi | null, now = new Date(), send?: PushSend): Promise<void> {
  const before = conn.prepare(`SELECT id FROM social_schedules WHERE ${IS_ACTIVE}`).pluck().all() as number[];
  const rows = (status: ScheduleStatus) => conn.prepare("SELECT * FROM social_schedules WHERE status=? ORDER BY publish_at, id").all(status) as Row[];
  // Gangguan pada satu jadwal tidak menghentikan jadwal akun lain; dicoba lagi di putaran berikutnya.
  const each = async (list: Row[], run: (r: Row) => Promise<void>) => {
    for (const r of list) {
      try {
        await run(r);
      } catch (e) {
        console.error(`[jadwal unggah] #${r.id}:`, e instanceof ReplizError ? pick(e.message, "id") : e);
      }
    }
  };
  expire(conn);
  if (api) {
    await each(rows("mengirim"), (r) => reconcile(conn, api, r, now));
    await each(rows("dikirim"), (r) => follow(conn, api, r, now));
  }
  // Tidak ada kabar berjam-jam (atau kunci Repliz dihapus): jangan dibiarkan menggantung.
  for (const r of [...rows("mengirim"), ...rows("dikirim")]) if (now.getTime() > Date.parse(r.publish_at) + GIVE_UP_MS) finish(conn, r, "gagal", UNSURE);
  await each(rows("terjadwal"), async (r) => {
    const left = Date.parse(r.publish_at) - now.getTime();
    if (left < -MISSED_MS) finish(conn, r, "gagal", m("Jam tayang terlewat sebelum unggahan sempat dikirim.", "The publish time passed before the post could be sent."));
    // Diperiksa lagi tepat sebelum dikirim: panggilan Repliz di atas bisa memakan waktu.
    else if (api && left <= LEAD_MS && !staleReason(conn, r)) await dispatch(conn, api, r, now);
  });
  if (store) await sweepMedia(conn, store);
  const ended = conn.prepare("SELECT * FROM social_schedules WHERE status IN ('gagal','batal') AND id IN (SELECT value FROM json_each(?))").all(JSON.stringify(before)) as Row[];
  // Pembatalan lewat tombol tidak punya alasan dan tidak perlu dikabarkan.
  for (const r of ended) if (r.created_by && r.error) await notifyUser(conn, r.created_by, {
    id: `jadwal-${r.id}`, title: r.status === "gagal" ? m("Unggahan gagal", "Post failed") : m("Jadwal unggah dibatalkan", "Scheduled post cancelled"), body: `${r.idea}. ${r.error}`, url: "/media-sosial#jadwal",
  }, send);
}

/** Salinan visual dihapus begitu jadwalnya selesai; tautannya sendiri sudah mati saat statusnya berubah. */
async function sweepMedia(conn: DB, store: ObjectStore): Promise<void> {
  const rows = conn.prepare(`SELECT id, media FROM social_schedules WHERE NOT ${IS_ACTIVE} AND media<>'[]' ORDER BY id LIMIT 50`).all() as Pick<Row, "id" | "media">[];
  for (const r of rows) if (await dropCopies(store, mediaOf(r))) conn.prepare("UPDATE social_schedules SET media='[]' WHERE id=?").run(r.id);
}

const shared = globalThis as typeof globalThis & { __socialSchedules?: Promise<void> | null };

/** Dipanggil tiap menit oleh instrumentation.ts; tidak pernah dua putaran sekaligus. */
export function tickSchedules(conn: DB, store: ObjectStore | null): void {
  if (shared.__socialSchedules || !conn.prepare(`SELECT 1 FROM social_schedules WHERE ${IS_ACTIVE} OR media<>'[]' LIMIT 1`).get()) return;
  const key = readKey(conn);
  shared.__socialSchedules = runSchedules(conn, store, key && createRepliz(key)).catch((e) => console.error("[jadwal unggah]", e)).finally(() => { shared.__socialSchedules = null; });
}

/** Objek untuk tautan visual `/api/unggahan/{token}/{nama}`. Terbuka hanya selama Repliz memegang jadwalnya. */
export function sharedMedia(conn: DB, token: string, file: string): { key: string; mime: string } | null {
  const n = /^([1-9]\d?)\.(jpg|mp4|mov)$/.exec(file);
  if (!n || !/^[0-9a-f]{32}$/.test(token)) return null;
  const r = conn.prepare("SELECT media FROM social_schedules WHERE token=? AND status IN ('mengirim','dikirim')").get(token) as Pick<Row, "media"> | undefined;
  const x = r && mediaOf(r)[Number(n[1]) - 1];
  return x && x.ext === n[2] ? { key: x.key, mime: MIMES[x.ext] } : null;
}

// ---------- Untuk halaman ----------

export type ScheduleView = {
  id: number; content_id: number | null; project_id: number | null; month: string | null; account_id: number; idea: string; publish_at: string; type: ScheduleType;
  status: ScheduleStatus; post_url: string | null; error: string | null;
};
const VIEW = `SELECT s.*, c.project_id, substr(c.publish_date,1,7) AS month FROM social_schedules s LEFT JOIN content_items c ON c.id=s.content_id`;

/** Jadwal yang kontennya baru diubah langsung tampil batal, tanpa menunggu putaran tugas latar. */
function view(conn: DB, r: Row & { project_id: number | null; month: string | null }): ScheduleView {
  const why = r.status === "terjadwal" ? staleReason(conn, r) : null;
  return {
    id: r.id, content_id: r.content_id, project_id: r.project_id, month: r.month, account_id: r.account_id, idea: r.idea, publish_at: r.publish_at, type: r.type,
    status: why ? "batal" : r.status, post_url: r.post_url, error: why ?? r.error,
  };
}

/** Jadwal terakhir tiap konten. */
export function latestSchedules(conn: DB, contentIds: number[]): Map<number, ScheduleView> {
  const rows = conn.prepare(`${VIEW} WHERE s.id IN (SELECT MAX(id) FROM social_schedules WHERE content_id IN (SELECT value FROM json_each(?)) GROUP BY content_id)`)
    .all(JSON.stringify(contentIds)) as (Row & { project_id: number; month: string })[];
  return new Map(rows.map((r) => [r.content_id!, view(conn, r)]));
}

/** Yang akan tayang (terdekat dulu), lalu hasil 7 hari terakhir. `accountIds` dari socialAccounts (sudah disaring hak aksesnya). */
export function scheduleBoard(conn: DB, accountIds: number[], now = new Date()): ScheduleView[] {
  const rows = conn.prepare(
    `${VIEW} WHERE s.account_id IN (SELECT value FROM json_each(?)) AND (s.${IS_ACTIVE} OR (s.publish_at >= ? AND NOT (s.status='batal' AND s.error IS NULL)))
     ORDER BY s.${IS_ACTIVE} DESC, CASE WHEN s.${IS_ACTIVE} THEN s.publish_at END, s.publish_at DESC LIMIT 50`,
  ).all(JSON.stringify(accountIds), new Date(now.getTime() - 7 * 24 * 60 * MIN).toISOString()) as (Row & { project_id: number | null; month: string | null })[];
  return rows.map((r) => view(conn, r));
}

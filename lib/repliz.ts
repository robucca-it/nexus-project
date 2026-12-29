// Klien API Repliz (media sosial): membaca insight dan menjadwalkan unggahan. Kunci API bisa mengunggah ke semua
// akun klien, jadi disimpan terenkripsi di tabel settings dan tidak pernah ditampilkan lagi. Tidak bergantung pada Next.js.
//
// Kontrak yang dipakai (docs.repliz.com/api, dibaca 2026-12-29), semua dengan Basic auth accessKey:secretKey:
//   GET /public/me                                -> { plan, expiredAt }                         semua paket
//   GET /public/account?page&limit                -> { docs: [{ _id, type, name, username, isConnected, ... }], hasNextPage }  Standard+
//   GET /public/account/{id}/statistic            -> bentuknya berbeda per platform (accountStats)               Standard+
//   GET /public/content?accountId&nextToken       -> { docs: [{ id, description, type, medias, url, createdAt }], nextToken }  Gold
//   GET /public/content/{id}/statistic?accountId  -> bentuknya berbeda per platform (postStats)                  Gold
//   POST /public/schedule { title, description, topic, type, medias, replies, accountId, scheduleAt } -> { scheduleId }  Premium+
//   GET /public/schedule/{id}                     -> { _id, status: pending|process|success|error, postUrl, errorMessage }
//   GET /public/schedule?page&limit&accountIds[]&fromDate&toDate, DELETE /public/schedule/{id}
//   Galat: { code, message }. 401 = kunci salah.
// Jawaban akun bisa memuat token platform klien: hanya kolom yang disebut di sini yang diambil, sisanya dibuang.
import crypto from "node:crypto";
import { getSetting, setSetting, type DB } from "./db.ts";
import { m } from "./i18n.ts";

export type ReplizKey = { access: string; secret: string };

export class ReplizError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.status = status;
  }
}

const API = "https://api.repliz.com";
const TIMEOUT_MS = 30_000;
const K_KEY = "repliz_key";

// ---------- Kunci ----------

/** Kunci enkripsi diturunkan dari SESSION_SECRET, jadi salinan database saja tidak cukup untuk membuka kunci Repliz. */
function cipherKey(secret: string): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", secret, "narta-ops", "repliz-key", 32));
}

export function sealKey(key: ReplizKey, secret: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", cipherKey(secret), iv);
  const body = Buffer.concat([c.update(JSON.stringify(key), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}

/** null bila rusak atau SESSION_SECRET sudah berganti: kunci perlu diisi ulang. */
export function openKey(sealed: string, secret: string): ReplizKey | null {
  try {
    const raw = Buffer.from(sealed, "base64");
    const d = crypto.createDecipheriv("aes-256-gcm", cipherKey(secret), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    const v = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8")) as Partial<ReplizKey>;
    return typeof v.access === "string" && typeof v.secret === "string" ? { access: v.access, secret: v.secret } : null;
  } catch {
    return null;
  }
}

const envSecret = () => process.env.SESSION_SECRET ?? "";

export function readKey(conn: DB): ReplizKey | null {
  const sealed = getSetting(conn, K_KEY);
  return sealed ? openKey(sealed, envSecret()) : null;
}

export function storeKey(conn: DB, key: ReplizKey, userId: number) {
  setSetting(conn, K_KEY, sealKey(key, envSecret()), userId);
}

export function dropKey(conn: DB) {
  conn.prepare("DELETE FROM settings WHERE key=?").run(K_KEY);
}

/** Kunci dari form: tanpa spasi atau karakter tak sah yang ikut tersalin. */
export function parseKey(access: unknown, secret: unknown): ReplizKey | null {
  const ok = (v: unknown): v is string => typeof v === "string" && /^[\x21-\x7e]{4,300}$/.test(v.trim());
  if (!ok(access) || !ok(secret) || access.includes(":")) return null;
  return { access: access.trim(), secret: secret.trim() };
}

// ---------- Panggilan ----------

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const https = (v: unknown): string | null => (typeof v === "string" && v.length <= 2000 && URL.canParse(v) && new URL(v).protocol === "https:" ? v : null);
const ID = /^[A-Za-z0-9_.:=-]{1,200}$/;

export type ReplizAccount = { id: string; platform: string; name: string; username: string | null; connected: boolean };
export type ReplizPost = { id: string; type: string | null; caption: string | null; url: string | null; thumbnail: string | null; postedAt: string };

export type ScheduleType = "image" | "video" | "reel" | "album" | "story";
export type ScheduleInput = { accountId: string; type: ScheduleType; description: string; medias: { type: "image" | "video"; url: string }[]; scheduleAt: string; additionalInfo?: { isShareToFeed: boolean } };
export type ReplizSchedule = { id: string; status: "pending" | "process" | "success" | "error"; description: string; scheduleAt: string; postUrl: string | null; error: string | null };

export type ReplizComment = { id: string; accountId: string; author: string; text: string; reply: boolean; at: string; postText: string | null; postUrl: string | null };

export type ReplizApi = {
  me(): Promise<{ plan: string; expiresAt: string | null }>;
  accounts(): Promise<ReplizAccount[]>;
  accountStatistic(id: string): Promise<Json>;
  posts(accountId: string, next: string | null): Promise<{ posts: ReplizPost[]; next: string | null }>;
  postStatistic(accountId: string, postId: string): Promise<Json>;
  /**
   * Menitipkan unggahan ke Repliz. Tidak pernah diulang sendiri: galat dengan status 0 atau 5xx berarti
   * hasilnya TIDAK diketahui, dan pemanggil harus memeriksa `schedules` sebelum mengirim lagi.
   */
  createSchedule(s: ScheduleInput): Promise<string>;
  schedule(id: string): Promise<ReplizSchedule>;
  schedules(accountId: string, from: string, to: string): Promise<ReplizSchedule[]>;
  deleteSchedule(id: string): Promise<void>;
  /** Komentar yang belum ditangani di Repliz, terbaru lebih dulu. */
  comments(accountIds: string[], page: number): Promise<{ comments: ReplizComment[]; more: boolean }>;
  /** Komentar masih menunggu? Repliz menandainya selesai sendiri begitu balasan terkirim. */
  commentPending(id: string): Promise<boolean>;
  /** Membalas di platform, terbaca publik. Tidak pernah diulang sendiri: lihat catatan di `createSchedule`. */
  replyComment(id: string, text: string): Promise<void>;
  /** Hanya mengubah status di Repliz; tidak ada yang dikirim ke platform. */
  setComment(id: string, status: "pending" | "resolved"): Promise<void>;
};

const SCHEDULE_STATUSES = ["pending", "process", "success", "error"] as const;
function toSchedule(d: Json): ReplizSchedule | null {
  const id = str(d._id ?? d.id, 200);
  const status = SCHEDULE_STATUSES.find((x) => x === d.status);
  const at = typeof d.scheduleAt === "string" ? Date.parse(d.scheduleAt) : NaN;
  if (!ID.test(id) || !status || Number.isNaN(at)) return null;
  return { id, status, description: typeof d.description === "string" ? d.description : "", scheduleAt: new Date(at).toISOString(), postUrl: https(d.postUrl), error: str(d.errorMessage, 300) || null };
}
const unreadable = () => new ReplizError(m("Jawaban Repliz tidak dapat dibaca.", "The Repliz response could not be read."));

export function createRepliz(key: ReplizKey, fetchFn: typeof fetch = fetch, api = process.env.REPLIZ_TEST_ORIGIN || API): ReplizApi {
  const auth = `Basic ${Buffer.from(`${key.access}:${key.secret}`).toString("base64")}`;

  async function call(method: "GET" | "POST" | "PUT" | "DELETE", path: string, query: Record<string, string | string[]> = {}, send?: Json): Promise<Json> {
    const retries = method === "GET" ? 1 : 0; // hanya membaca yang aman diulang
    const headers = { Authorization: auth, Accept: "application/json", ...(send ? { "Content-Type": "application/json" } : {}) };
    const url = `${api}/public${path}${Object.keys(query).length ? `?${new URLSearchParams(Object.entries(query).flatMap(([k, v]) => [v].flat().map((x) => [k, x])))}` : ""}`;
    for (let attempt = 0; ; attempt++) {
      let r: Response, text: string;
      try {
        r = await fetchFn(url, { method, headers, body: send && JSON.stringify(send), redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
        text = await r.text();
      } catch {
        if (attempt < retries) continue;
        throw new ReplizError(m("Repliz tidak dapat dihubungi.", "Repliz is unavailable."));
      }
      if ((r.status === 429 || r.status >= 502) && attempt < retries) {
        await new Promise((ok) => setTimeout(ok, 2000));
        continue;
      }
      let body: Json = {};
      try {
        body = obj(JSON.parse(text));
      } catch {
        if (r.ok && method !== "DELETE" && r.status !== 204) throw unreadable();
      }
      if (r.ok) return body;
      if (r.status === 401) throw new ReplizError(m("Kunci API Repliz ditolak.", "The Repliz API key was rejected."), 401);
      if (r.status === 402 || r.status === 403) throw new ReplizError(m("Paket Repliz saat ini tidak mencakup fitur ini.", "The current Repliz plan does not include this feature."), r.status);
      const detail = str(body.message, 200);
      throw new ReplizError(m(`Repliz menolak permintaan (${r.status})${detail ? `: ${detail}` : "."}`, `Repliz rejected the request (${r.status})${detail ? `: ${detail}` : "."}`), r.status);
    }
  }

  const get = (path: string, query?: Record<string, string | string[]>) => call("GET", path, query);

  return {
    async me() {
      const b = await get("/me");
      return { plan: str(b.plan, 30), expiresAt: typeof b.expiredAt === "string" && !Number.isNaN(Date.parse(b.expiredAt)) ? b.expiredAt : null };
    },
    async accounts() {
      const out: ReplizAccount[] = [];
      for (let page = 1; page <= 20; page++) {
        const b = await get("/account", { page: String(page), limit: "100" });
        for (const a of list(b.docs)) {
          const id = str(a._id ?? a.id, 200);
          if (!ID.test(id)) continue;
          out.push({ id, platform: str(a.type, 30), name: str(a.name, 120) || str(a.username, 120) || id, username: str(a.username, 120).replace(/^@/, "") || null, connected: a.isConnected !== false });
        }
        if (b.hasNextPage !== true) return out;
      }
      return out;
    },
    accountStatistic: (id) => get(`/account/${encodeURIComponent(id)}/statistic`),
    async posts(accountId, next) {
      const b = await get("/content", { accountId, ...(next ? { nextToken: next } : {}) });
      const posts = list(b.docs).flatMap((d): ReplizPost[] => {
        const id = str(d.id, 200);
        const at = typeof d.createdAt === "string" ? Date.parse(d.createdAt) : NaN;
        if (!id || Number.isNaN(at)) return [];
        const media = list(d.medias)[0] ?? {};
        return [{
          id, type: str(d.type, 20) || null, caption: str(d.description, 500) || str(d.title, 500) || null, url: https(d.url),
          thumbnail: https(media.thumbnail) ?? (media.type === "image" ? https(media.url) : null), postedAt: new Date(at).toISOString(),
        }];
      });
      return { posts, next: typeof b.nextToken === "string" && b.nextToken ? b.nextToken : null };
    },
    postStatistic: (accountId, postId) => get(`/content/${encodeURIComponent(postId)}/statistic`, { accountId }),
    async createSchedule({ medias, ...s }) {
      const b = await call("POST", "/schedule", {}, { title: "", topic: "", ...s, medias, replies: [] });
      const id = str(b.scheduleId ?? b._id ?? b.id, 200);
      if (!ID.test(id)) throw unreadable();
      return id;
    },
    async schedule(id) {
      const s = toSchedule(await get(`/schedule/${encodeURIComponent(id)}`));
      if (!s) throw unreadable();
      return s;
    },
    async schedules(accountId, from, to) {
      const b = await get("/schedule", { page: "1", limit: "100", "accountIds[]": accountId, fromDate: from, toDate: to });
      if (!Array.isArray(b.docs)) throw unreadable();
      return list(b.docs).flatMap((d) => toSchedule(d) ?? []);
    },
    async deleteSchedule(id) {
      await call("DELETE", `/schedule/${encodeURIComponent(id)}`);
    },
    async comments(accountIds, page) {
      const b = await get("/comment", { page: String(page), limit: "100", status: "pending", "accountIds[]": accountIds });
      if (!Array.isArray(b.docs)) throw unreadable();
      const comments = list(b.docs).flatMap((d): ReplizComment[] => {
        const c = obj(d.comment), post = obj(d.content), owner = obj(c.owner);
        const id = str(d._id ?? d.id, 200), accountId = str(d.accountId, 200);
        const at = Date.parse(String(c.createdAt ?? d.createdAt));
        // Komentar dari akun itu sendiri tidak perlu dibalas.
        const own = typeof owner.id === "string" && owner.id !== "" && owner.id === obj(d.account).generatedId;
        if (!ID.test(id) || !accountId || Number.isNaN(at) || own) return [];
        return [{
          id, accountId, author: str(owner.name, 120) || str(owner.username, 120), text: typeof c.text === "string" ? c.text.trim().slice(0, 3000) : "", reply: typeof c.parentId === "string" && c.parentId !== "",
          at: new Date(at).toISOString(), postText: str(post.description, 300) || str(post.title, 300) || null, postUrl: https(post.url),
        }];
      });
      return { comments, more: b.hasNextPage === true };
    },
    async commentPending(id) {
      return (await get(`/comment/${encodeURIComponent(id)}`)).status === "pending";
    },
    async replyComment(id, text) {
      await call("POST", `/comment/${encodeURIComponent(id)}`, {}, { text });
    },
    async setComment(id, status) {
      await call("PUT", `/comment/${encodeURIComponent(id)}/status`, {}, { status });
    },
  };
}

// ---------- Menyeragamkan angka ----------
// null = platform tidak memberi angka itu. Jangan diisi nol: nol berarti benar-benar tidak ada.

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);
const sum = (...v: (number | null)[]): number | null => (v.every((x) => x === null) ? null : v.reduce<number>((a, x) => a + (x ?? 0), 0));
const minus = (a: number | null, b: number | null): number | null => (a === null ? null : a - (b ?? 0));
const day = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

export type DayStats = { date: string; followers: number | null; views: number | null; reach: number | null; interactions: number | null };
/** Total akun untuk 28-30 hari terakhir (tergantung platform); `gained` = pengikut baru dikurangi yang berhenti. */
export type AccountStats = { followers: number | null; gained: number | null; views: number | null; reach: number | null; interactions: number | null };

/** Platform yang angka akunnya disediakan Repliz. X, WhatsApp, Telegram, dan Shopee tidak. */
export const STAT_PLATFORMS: ReadonlySet<string> = new Set(["instagram", "facebook", "threads", "tiktok", "youtube", "linkedin", "pinterest"]);

export function accountStats(platform: string, raw: Json): { stats: AccountStats; days: DayStats[] } {
  const s = obj(raw.summary);
  const metrics = list(raw.metrics);
  const daily = (rows: Json[], pick: (r: Json) => Partial<DayStats>): DayStats[] =>
    rows.flatMap((r) => {
      const date = day(r.date);
      return date ? [{ date, followers: null, views: null, reach: null, interactions: null, ...pick(r) }] : [];
    });
  const total = (days: DayStats[], k: "views" | "interactions") => sum(...days.map((d) => d[k]));
  const base = { followers: num(raw.followersCount), gained: null, views: null, reach: null, interactions: null };
  switch (platform) {
    case "instagram":
      return {
        stats: { ...base, gained: minus(num(raw.newFollows), num(raw.unfollows)), views: num(raw.views), reach: num(raw.reach), interactions: num(raw.totalInteractions) },
        days: daily(metrics, (r) => ({ reach: num(r.reach) })),
      };
    case "facebook":
      return {
        stats: { ...base, gained: minus(num(s.newFollows), num(s.unfollows)), views: num(s.views), reach: num(s.reach), interactions: num(s.engagement) },
        days: daily(metrics, (r) => ({ views: num(r.views), reach: num(r.reach), interactions: num(r.engagement) })),
      };
    case "threads": {
      const v = obj(raw.views);
      return {
        stats: { ...base, views: num(v.total), interactions: sum(num(raw.likes), num(raw.replies), num(raw.reposts), num(raw.quotes)) },
        days: daily(list(v.graphs), (r) => ({ views: num(r.value) })),
      };
    }
    case "tiktok": {
      const days = daily(metrics, (r) => ({ followers: num(r.dailyTotalFollowers), views: num(r.videoViews), interactions: sum(num(r.likes), num(r.comments), num(r.shares)) }));
      // Penonton unik per hari tidak boleh dijumlahkan menjadi jangkauan sebulan, jadi reach dibiarkan kosong.
      return { stats: { ...base, gained: minus(sum(...metrics.map((r) => num(r.dailyNewFollowers))), sum(...metrics.map((r) => num(r.dailyLostFollowers)))), views: total(days, "views"), interactions: total(days, "interactions") }, days };
    }
    case "youtube":
      return {
        stats: { ...base, followers: num(raw.subscribersCount), gained: minus(num(s.subscribersGained), num(s.subscribersLost)), views: num(s.views), interactions: sum(num(s.likes), num(s.comments), num(s.shares)) },
        days: daily(metrics, (r) => ({ views: num(r.views), interactions: sum(num(r.likes), num(r.comments), num(r.shares)) })),
      };
    case "linkedin":
      // `engagement` LinkedIn tidak dijelaskan satuannya di dokumentasi, jadi interaksi dihitung dari komponennya.
      return {
        stats: { ...base, gained: num(s.newFollowers), views: num(s.impressions), interactions: sum(num(s.likes), num(s.comments), num(s.shares)) },
        days: daily(metrics, (r) => ({ views: num(r.impressions), interactions: sum(num(r.likes), num(r.comments), num(r.shares)) })),
      };
    case "pinterest":
      return {
        stats: { ...base, views: num(s.impression), interactions: num(s.engagement) },
        days: daily(metrics, (r) => ({ views: num(r.impression), interactions: num(r.engagement) })),
      };
    default:
      return { stats: base, days: [] };
  }
}

export type PostStats = { views: number | null; reach: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; interactions: number | null };

/** Interaksi = suka + komentar + bagikan + simpan, dihitung sama untuk semua platform supaya bisa dibandingkan. */
export function postStats(platform: string, raw: Json): PostStats {
  const ins = obj(raw.insight);
  const likes = platform === "facebook" ? num(ins.reaction) ?? num(raw.like) : platform === "pinterest" ? num(raw.reaction) : num(raw.like);
  const comments = platform === "threads" ? num(raw.replies) : num(raw.comment);
  const shares = platform === "threads" ? sum(num(raw.share), num(raw.repost), num(raw.quotes)) : platform === "youtube" ? num(ins.shares) : num(raw.share);
  const saves = num(raw.saved) ?? num(raw.save) ?? (platform === "tiktok" ? num(raw.favourite) : null);
  return {
    views: num(raw.views) ?? num(ins.views) ?? num(raw.impression), reach: num(raw.reach) ?? num(ins.reach),
    likes, comments, shares, saves, interactions: sum(likes, comments, shares, saves),
  };
}

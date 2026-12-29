// Media sosial: menyimpan insight akun dari Repliz (lib/repliz.ts) dan membacanya untuk halaman Media sosial.
// Bagian ini hanya membaca dari Repliz; unggahan ada di lib/socialSchedule.ts. Tanpa AI.
import { canAccess, type Viewer } from "./access.ts";
import { getSetting, setSetting, type DB } from "./db.ts";
import { m, pick } from "./i18n.ts";
import { ReplizError, STAT_PLATFORMS, accountStats, createRepliz, dropKey, postStats, readKey, storeKey, type AccountStats, type ReplizApi, type ReplizKey } from "./repliz.ts";
import { addDays, todayWIB } from "./util.ts";

/** Media sosial milik Studio Narta: staf WP Build tidak punya akses. */
export const maySeeSocial = (u: Viewer) => canAccess(u, "NRT");

export const SOCIAL_PLATFORMS: Record<string, string> = {
  instagram: "Instagram", tiktok: "TikTok", facebook: "Facebook", threads: "Threads", youtube: "YouTube", linkedin: "LinkedIn", pinterest: "Pinterest",
  twitter: "X", whatsapp: "WhatsApp", telegram: "Telegram", shopee: "Shopee", google_business: "Google Business",
};
export const platformName = (p: string) => SOCIAL_PLATFORMS[p] ?? p;

/** Rentang insight: platform memberi 28 sampai 30 hari terakhir. */
export const WINDOW_DAYS = 30;
const MAX_PAGES = 3;
const MAX_POSTS = 60;
const PARALLEL = 3;
const HOUR = 3600_000;
const EVERY_MS = 6 * HOUR;
export const MANUAL_GAP_MS = 15 * 60_000;

const K_PLAN = "repliz_plan", K_EXPIRES = "repliz_expires_at", K_AT = "repliz_sync_at", K_TRY = "repliz_try_at", K_ERROR = "repliz_error";

// ---------- Sambungan ----------

export type SocialStatus = { connected: boolean; plan: string | null; expiresAt: string | null; syncedAt: string | null; error: string | null; running: boolean };

// Dipakai bersama oleh halaman dan tugas latar, yang bisa memuat modul ini dua kali.
const shared = globalThis as typeof globalThis & { __socialSync?: Promise<unknown> | null };

export function socialStatus(conn: DB): SocialStatus {
  return {
    connected: readKey(conn) !== null, plan: getSetting(conn, K_PLAN) || null, expiresAt: getSetting(conn, K_EXPIRES) || null,
    syncedAt: getSetting(conn, K_AT) || null, error: getSetting(conn, K_ERROR) || null, running: !!shared.__socialSync,
  };
}

/** Insight per konten hanya ada di paket Gold. Paket yang belum diketahui dicoba dulu. */
export const plansPosts = (plan: string | null) => !plan || !["free", "standard", "premium"].includes(plan);

/** Unggahan terjadwal ada di paket Premium dan Gold. */
export const plansSchedule = (plan: string | null) => !plan || !["free", "standard"].includes(plan);

async function refreshPlanAndAccounts(conn: DB, api: ReplizApi) {
  const me = await api.me();
  const accounts = await api.accounts();
  conn.transaction(() => {
    setSetting(conn, K_PLAN, me.plan);
    setSetting(conn, K_EXPIRES, me.expiresAt ?? "");
    const seen = new Set(accounts.map((a) => a.id));
    const up = conn.prepare(
      `INSERT INTO social_accounts (repliz_id, platform, name, username, connected) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(repliz_id) DO UPDATE SET platform=excluded.platform, name=excluded.name, username=excluded.username, connected=excluded.connected, gone=0`,
    );
    for (const a of accounts) up.run(a.id, a.platform, a.name, a.username, a.connected ? 1 : 0);
    for (const r of conn.prepare("SELECT id, repliz_id FROM social_accounts WHERE gone=0").all() as { id: number; repliz_id: string }[]) {
      if (!seen.has(r.repliz_id)) conn.prepare("UPDATE social_accounts SET gone=1 WHERE id=?").run(r.id);
    }
  })();
  return accounts.length;
}

/** Simpan kunci setelah terbukti diterima Repliz, lalu muat daftar akunnya. */
export async function connectRepliz(conn: DB, key: ReplizKey, userId: number, api: ReplizApi = createRepliz(key)): Promise<{ ok: true; accounts: number } | { ok: false; error: string }> {
  try {
    const n = await refreshPlanAndAccounts(conn, api);
    storeKey(conn, key, userId);
    setSetting(conn, K_ERROR, "");
    return { ok: true, accounts: n };
  } catch (e) {
    if (e instanceof ReplizError) return { ok: false, error: e.message };
    throw e;
  }
}

/** Kunci dihapus; insight yang sudah tersimpan tetap ada. */
export function disconnectRepliz(conn: DB) {
  dropKey(conn);
  setSetting(conn, K_ERROR, "");
}

// ---------- Pengambilan ----------

type AccountRow = { id: number; repliz_id: string; platform: string };

async function pool<T>(items: T[], size: number, run: (x: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    for (let x = queue.shift(); x !== undefined; x = queue.shift()) await run(x);
  }));
}

async function syncStats(conn: DB, api: ReplizApi, a: AccountRow, now: Date) {
  const { stats, days } = accountStats(a.platform, await api.accountStatistic(a.repliz_id));
  const today = todayWIB(now);
  // Angka yang tidak diberikan platform tidak boleh menghapus angka yang sudah tersimpan.
  const up = conn.prepare(
    `INSERT INTO social_days (account_id, date, followers, views, reach, interactions) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id, date) DO UPDATE SET followers=COALESCE(excluded.followers, followers), views=COALESCE(excluded.views, views),
       reach=COALESCE(excluded.reach, reach), interactions=COALESCE(excluded.interactions, interactions)`,
  );
  conn.transaction(() => {
    for (const d of days) up.run(a.id, d.date, d.followers, d.views, d.reach, d.interactions);
    if (stats.followers !== null) up.run(a.id, today, stats.followers, null, null, null);
    conn.prepare("UPDATE social_accounts SET stats=?, stats_at=?, stats_error=NULL WHERE id=?").run(JSON.stringify(stats), now.toISOString(), a.id);
  })();
}

async function syncPosts(conn: DB, api: ReplizApi, a: AccountRow, now: Date) {
  const since = new Date(now.getTime() - WINDOW_DAYS * 24 * HOUR).toISOString();
  const posts = [];
  let next: string | null = null, whole = false;
  for (let page = 0; page < MAX_PAGES && !whole; page++) {
    const r = await api.posts(a.repliz_id, next);
    posts.push(...r.posts.filter((p) => p.postedAt >= since));
    next = r.next;
    // Terbaru lebih dulu. Konten yang disematkan bisa muncul di depan, jadi yang diperiksa konten terakhir di halaman.
    whole = !next || (r.posts.length > 0 && r.posts[r.posts.length - 1].postedAt < since);
  }
  const kept = posts.slice(0, MAX_POSTS);
  const up = conn.prepare(
    `INSERT INTO social_posts (account_id, post_id, type, caption, url, thumbnail, posted_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id, post_id) DO UPDATE SET type=excluded.type, caption=excluded.caption, url=excluded.url, thumbnail=excluded.thumbnail, posted_at=excluded.posted_at, gone=0`,
  );
  conn.transaction(() => {
    // Seluruh rentang terbaca: konten yang tidak muncul lagi berarti sudah dihapus di platformnya.
    if (whole && posts.length <= MAX_POSTS) conn.prepare("UPDATE social_posts SET gone=1 WHERE account_id=? AND posted_at>=?").run(a.id, since);
    for (const p of kept) up.run(a.id, p.id, p.type, p.caption, p.url, p.thumbnail, p.postedAt);
  })();
  const save = conn.prepare("UPDATE social_posts SET views=?, reach=?, likes=?, comments=?, shares=?, saves=?, interactions=?, stats_at=? WHERE account_id=? AND post_id=?");
  let failed: ReplizError | null = null, ok = 0;
  await pool(kept, PARALLEL, async (p) => {
    try {
      const s = postStats(a.platform, await api.postStatistic(a.repliz_id, p.id));
      save.run(s.views, s.reach, s.likes, s.comments, s.shares, s.saves, s.interactions, now.toISOString(), a.id, p.id);
      ok++;
    } catch (e) {
      if (!(e instanceof ReplizError)) throw e;
      failed = e;
    }
  });
  // Satu konten gagal tidak menutupi yang lain; angkanya tetap angka pengambilan sebelumnya.
  if (failed && ok === 0) throw failed;
}

/** Ambil ulang akun yang sudah dipasangkan. Kegagalan satu akun dicatat di akunnya dan tidak menghentikan yang lain. */
export async function syncAll(conn: DB, api: ReplizApi, opts: { onlyNew?: boolean; now?: Date } = {}): Promise<void> {
  const now = opts.now ?? new Date();
  setSetting(conn, K_TRY, now.toISOString());
  try {
    if (!opts.onlyNew) await refreshPlanAndAccounts(conn, api);
    const rows = (conn.prepare(
      `SELECT id, repliz_id, platform FROM social_accounts WHERE gone=0 AND (client_id IS NOT NULL OR internal=1) AND (? = 0 OR stats_at IS NULL) ORDER BY id`,
    ).all(opts.onlyNew ? 1 : 0) as AccountRow[]).filter((a) => STAT_PLATFORMS.has(a.platform));
    const withPosts = plansPosts(getSetting(conn, K_PLAN) || null);
    for (const a of rows) {
      for (const [column, run] of [["stats_error", syncStats], ["posts_error", withPosts ? syncPosts : async () => {}]] as const) {
        try {
          await run(conn, api, a, now);
          conn.prepare(`UPDATE social_accounts SET ${column}=NULL WHERE id=?`).run(a.id);
        } catch (e) {
          if (!(e instanceof ReplizError) || e.status === 401) throw e;
          conn.prepare(`UPDATE social_accounts SET ${column}=? WHERE id=?`).run(e.message, a.id);
        }
      }
    }
    if (!opts.onlyNew) setSetting(conn, K_AT, now.toISOString());
    setSetting(conn, K_ERROR, "");
  } catch (e) {
    const known = e instanceof ReplizError;
    setSetting(conn, K_ERROR, known ? e.message : m("Pengambilan insight gagal.", "The insights update failed."));
    console.error("[media sosial] gagal:", known ? pick(e.message, "id") : e);
  }
}

/** Jalankan di latar, satu kali pada satu waktu. false = tidak tersambung atau sedang berjalan. */
export function startSync(conn: DB, opts: { onlyNew?: boolean } = {}): boolean {
  const key = readKey(conn);
  if (!key || shared.__socialSync) return false;
  shared.__socialSync = syncAll(conn, createRepliz(key), opts).catch((e) => console.error("[media sosial]", e)).finally(() => { shared.__socialSync = null; });
  return true;
}

/** Waktunya mengambil ulang? Tiap 6 jam; setelah gagal dicoba lagi pada pemeriksaan jam berikutnya. */
export function syncDue(conn: DB, now = new Date()): boolean {
  if (!readKey(conn)) return false;
  const last = Date.parse(getSetting(conn, K_AT) || "");
  return Number.isNaN(last) || now.getTime() - last >= EVERY_MS;
}

/** Tombol Perbarui dibatasi: angka platform sendiri hanya diperbarui tiap 15 menit. */
export function refreshAllowed(conn: DB, now = new Date()): boolean {
  const last = Date.parse(getSetting(conn, K_TRY) || "");
  return Number.isNaN(last) || now.getTime() - last >= MANUAL_GAP_MS || !!getSetting(conn, K_ERROR);
}

// ---------- Pemasangan akun ke klien (super admin) ----------

export type PairRow = { id: number; platform: string; name: string; username: string | null; pair: string };

export function pairRows(conn: DB): PairRow[] {
  return conn.prepare(
    `SELECT id, platform, name, username, CASE WHEN internal=1 THEN 'internal' ELSE COALESCE(CAST(client_id AS TEXT), '') END AS pair
     FROM social_accounts WHERE gone=0 ORDER BY name COLLATE NOCASE, platform`,
  ).all() as PairRow[];
}

/** Klien yang punya proyek Studio Narta. */
export function socialClients(conn: DB): { id: number; name: string }[] {
  return conn.prepare(
    "SELECT c.id, c.name FROM clients c WHERE EXISTS (SELECT 1 FROM projects p WHERE p.client_id=c.id AND p.agency='NRT') ORDER BY c.name COLLATE NOCASE LIMIT 500",
  ).all() as { id: number; name: string }[];
}

/** `pair`: id klien, "internal", atau "" (tidak ditampilkan). */
export function savePairs(conn: DB, pairs: { id: number; pair: string }[]): boolean {
  const clients = new Set(socialClients(conn).map((c) => String(c.id)));
  if (pairs.some((p) => p.pair !== "" && p.pair !== "internal" && !clients.has(p.pair))) return false;
  const set = conn.prepare("UPDATE social_accounts SET client_id=?, internal=? WHERE id=?");
  conn.transaction(() => {
    for (const p of pairs) set.run(p.pair && p.pair !== "internal" ? Number(p.pair) : null, p.pair === "internal" ? 1 : 0, p.id);
  })();
  return true;
}

// ---------- Untuk halaman ----------

export type Metric = "views" | "reach" | "followers";
export type SocialAccount = {
  id: number; platform: string; name: string; username: string | null; connected: boolean; clientId: number | null; client: string | null;
  stats: AccountStats | null; statsAt: string | null; statsError: string | null; postsError: string | null;
  /** Garis harian: tayangan bila ada, kalau tidak jangkauan (Instagram), kalau tidak pengikut. */
  metric: Metric | null; days: { date: string; value: number }[];
};

/** Akun yang boleh dilihat: hanya yang sudah dipasangkan, dan hanya untuk Studio Narta / super admin. */
export function socialAccounts(conn: DB, u: Viewer, today = todayWIB()): SocialAccount[] {
  if (!maySeeSocial(u)) return [];
  const rows = conn.prepare(
    `SELECT a.id, a.platform, a.name, a.username, a.connected, a.client_id, c.name AS client, a.stats, a.stats_at, a.stats_error, a.posts_error
     FROM social_accounts a LEFT JOIN clients c ON c.id=a.client_id
     WHERE a.gone=0 AND (a.client_id IS NOT NULL OR a.internal=1) ORDER BY a.internal, c.name COLLATE NOCASE, a.platform, a.name COLLATE NOCASE`,
  ).all() as { id: number; platform: string; name: string; username: string | null; connected: number; client_id: number | null; client: string | null; stats: string | null; stats_at: string | null; stats_error: string | null; posts_error: string | null }[];
  const daysOf = conn.prepare("SELECT date, followers, views, reach FROM social_days WHERE account_id=? AND date>=? ORDER BY date");
  return rows.map((r) => {
    const days = daysOf.all(r.id, addDays(today, -WINDOW_DAYS)) as ({ date: string } & Record<Metric, number | null>)[];
    const line = (k: Metric) => days.flatMap((d) => (d[k] === null ? [] : [{ date: d.date, value: d[k] }]));
    const metric = (["views", "reach", "followers"] as const).find((k) => line(k).length > 1) ?? null;
    return {
      id: r.id, platform: r.platform, name: r.name, username: r.username, connected: r.connected === 1, clientId: r.client_id, client: r.client,
      stats: r.stats ? (JSON.parse(r.stats) as AccountStats) : null, statsAt: r.stats_at, statsError: r.stats_error, postsError: r.posts_error,
      metric, days: metric ? line(metric) : [],
    };
  });
}

export type SocialTotals = { followers: number | null; gained: number | null; views: number | null; interactions: number | null; posts: number };

/** Jumlah beberapa akun. Jangkauan sengaja tidak dijumlahkan: orang yang sama bisa terhitung di beberapa akun. */
export function socialTotals(conn: DB, accounts: SocialAccount[], now = new Date()): SocialTotals {
  const add = (k: "followers" | "gained" | "views" | "interactions") => {
    const v = accounts.flatMap((a) => (a.stats?.[k] == null ? [] : [a.stats[k]]));
    return v.length ? v.reduce((x, y) => x + y, 0) : null;
  };
  const since = new Date(now.getTime() - WINDOW_DAYS * 24 * HOUR).toISOString();
  const posts = accounts.length === 0 ? 0 : conn.prepare(`SELECT COUNT(*) FROM social_posts WHERE gone=0 AND posted_at>=? AND account_id IN (${accounts.map(() => "?").join(",")})`).pluck().get(since, ...accounts.map((a) => a.id)) as number;
  return { followers: add("followers"), gained: add("gained"), views: add("views"), interactions: add("interactions"), posts };
}

export const POST_SORTS = { interaksi: "interactions", tayangan: "views", terbaru: "posted_at" } as const;
export type PostSort = keyof typeof POST_SORTS;
export type SocialPost = {
  id: number; account_id: number; type: string | null; caption: string | null; url: string | null; thumbnail: string | null; posted_at: string;
  views: number | null; reach: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; interactions: number | null;
};

/** `accountIds` harus berasal dari socialAccounts (sudah disaring hak aksesnya). */
export function socialPosts(conn: DB, accountIds: number[], sort: PostSort, limit = 20, now = new Date()): SocialPost[] {
  if (accountIds.length === 0) return [];
  const since = new Date(now.getTime() - WINDOW_DAYS * 24 * HOUR).toISOString();
  return conn.prepare(
    `SELECT id, account_id, type, caption, url, thumbnail, posted_at, views, reach, likes, comments, shares, saves, interactions
     FROM social_posts WHERE gone=0 AND posted_at>=? AND account_id IN (${accountIds.map(() => "?").join(",")})
     ORDER BY ${POST_SORTS[sort]} DESC NULLS LAST, posted_at DESC LIMIT ?`,
  ).all(since, ...accountIds, limit) as SocialPost[];
}

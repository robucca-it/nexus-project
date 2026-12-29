// Insight media sosial untuk Sora dan laporan klien: angka satu bulan dan konten yang hasilnya terbaik.
// Semua angka dihitung di sini dari data tersimpan (lib/social.ts). AI hanya membacanya; bagian angka di laporan
// ditulis kode (`performanceBlock`), dan angka lain yang muncul di tulisan AI diperiksa `strayNumbers`.
import type { Viewer } from "./access.ts";
import type { DB } from "./db.ts";
import { WINDOW_DAYS, maySeeSocial, platformName, socialAccounts, type SocialAccount } from "./social.ts";
import { addDays, dateInMonth, todayWIB } from "./util.ts";

const DAY = 24 * 3600_000;
const BEST_DAYS = 90;
/** Di bawah jumlah ini median akun belum berarti, jadi tidak ada konten yang disebut "terbaik". */
const MIN_POSTS = 5;
const BEST_RATIO = 1.2;
const BEST_LIMIT = 5;
const TOP_LIMIT = 5;

const nf = (n: number) => n.toLocaleString("id-ID");
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const dayOf = (at: string) => todayWIB(new Date(at));
const monthName = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
const handle = (a: { name: string; username: string | null }) => (a.username ? `@${a.username}` : a.name);
export const oneLine = (s: string | null, max: number) => {
  const t = [...(s ?? "").replace(/\s+/g, " ").trim()];
  return t.length > max ? `${t.slice(0, max).join("").trimEnd()}…` : t.join("");
};
const TYPES: Record<string, string> = { image: "Gambar", video: "Video", reel: "Reels", album: "Carousel", story: "Story", text: "Teks", link: "Tautan" };

export function clientAccounts(conn: DB, u: Viewer, clientId: number, today = todayWIB()): SocialAccount[] {
  return socialAccounts(conn, u, today).filter((a) => a.clientId === clientId);
}

// ---------- Angka satu bulan ----------

type Sum = { total: number; days: number };
type Post = { id: number; account_id: number; type: string | null; caption: string | null; url: string | null; posted_at: string; views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; interactions: number | null; stats_at: string | null };
export type MonthAccount = {
  id: number; platform: string; handle: string;
  followers: { value: number; date: string; change: number | null; since: string } | null;
  /** Jumlah angka harian yang tercatat di bulan itu; `days` = banyaknya hari yang punya angka. */
  views: Sum | null; interactions: Sum | null;
  /** Instagram tidak memberi tayangan harian: dipakai angka 30 hari terakhir, bila rentangnya sebagian besar di bulan itu. */
  window: { until: string; views: number | null; interactions: number | null } | null;
  posts: { count: number; views: number | null; interactions: number | null };
  /** Bulan sebelumnya, untuk perbandingan. */
  prev: { views: Sum | null; interactions: Sum | null };
  /** Angka harian bulan itu, untuk grafik. */
  daily: MonthDay[];
};
export type MonthDay = { date: string; followers: number | null; views: number | null; reach: number | null; interactions: number | null };
export type SocialMonth = { month: string; days: number; accounts: MonthAccount[]; top: Post[]; /** Seluruh konten berinteraksi, terbaik dahulu. */ posts: Post[]; takenAt: string | null };

const add = (v: (number | null)[]) => { const x = v.filter((n) => n !== null); return x.length ? x.reduce((a, b) => a + b, 0) : null; };

/** Angka satu bulan untuk akun yang sudah disaring hak aksesnya; null = tidak ada satu pun angka di bulan itu. */
export function socialMonth(conn: DB, accounts: SocialAccount[], month: string, now = new Date()): SocialMonth | null {
  const today = todayWIB(now);
  const first = `${month}-01`, end = dateInMonth(month, 31);
  if (accounts.length === 0 || first > today) return null;
  const last = end < today ? end : today;
  const daily = conn.prepare("SELECT date, followers, views, reach, interactions FROM social_days WHERE account_id=? AND date BETWEEN ? AND ? ORDER BY date");
  const posted = conn.prepare(
    `SELECT id, account_id, type, caption, url, posted_at, views, likes, comments, shares, saves, interactions, stats_at FROM social_posts
     WHERE account_id=? AND gone=0 AND posted_at>=? AND posted_at<? ORDER BY interactions DESC NULLS LAST, posted_at DESC`,
  );
  const from = new Date(`${first}T00:00:00+07:00`).toISOString(), to = new Date(Date.parse(`${end}T00:00:00+07:00`) + DAY).toISOString();
  const all: Post[] = [], out: MonthAccount[] = [], taken: string[] = [];
  for (const a of accounts) {
    const rows = daily.all(a.id, first, last) as MonthDay[];
    const sum = (k: "views" | "interactions", of = rows): Sum | null => {
      const v = of.flatMap((r) => (r[k] === null ? [] : [r[k]]));
      return v.length ? { total: v.reduce((x, y) => x + y, 0), days: v.length } : null;
    };
    const f = rows.filter((r) => r.followers !== null);
    const a0 = f[0], a1 = f.at(-1);
    const posts = posted.all(a.id, from, to) as Post[];
    const views = sum("views"), interactions = sum("interactions"), before = daily.all(a.id, `${addDays(first, -1).slice(0, 7)}-01`, addDays(first, -1)) as MonthDay[];
    const until = a.statsAt && dayOf(a.statsAt);
    const start = until && addDays(until, -WINDOW_DAYS);
    const lo = start && start > first ? start : first, hi = until && until < end ? until : end;
    const overlap = until && lo <= hi ? (Date.parse(hi) - Date.parse(lo)) / DAY : 0;
    const window = until && !views && !interactions && overlap >= 20 && (a.stats?.views != null || a.stats?.interactions != null)
      ? { until, views: a.stats.views, interactions: a.stats.interactions } : null;
    if (!a1 && !views && !interactions && !window && posts.length === 0) continue;
    all.push(...posts);
    if (a.statsAt) taken.push(a.statsAt);
    for (const p of posts) if (p.stats_at) taken.push(p.stats_at);
    out.push({
      id: a.id, platform: platformName(a.platform), handle: handle(a),
      followers: a1 ? { value: a1.followers!, date: a1.date, change: a0.date < a1.date ? a1.followers! - a0.followers! : null, since: a0.date } : null,
      views, interactions, window, posts: { count: posts.length, views: add(posts.map((p) => p.views)), interactions: add(posts.map((p) => p.interactions)) },
      prev: { views: sum("views", before), interactions: sum("interactions", before) },
      daily: rows,
    });
  }
  if (out.length === 0) return null;
  const best = all.filter((p) => (p.interactions ?? 0) > 0).sort((x, y) => y.interactions! - x.interactions! || (x.posted_at < y.posted_at ? 1 : -1));
  return { month, days: Number(last.slice(8)), accounts: out, top: best.slice(0, TOP_LIMIT), posts: best, takenAt: taken.sort().at(-1) ?? null };
}

const pair = (views: number | null, interactions: number | null) =>
  [views === null ? null : `${nf(views)} tayangan`, interactions === null ? null : `${nf(interactions)} interaksi`].filter(Boolean).join(" dan ");

/** Bagian angka laporan, dalam bahasa Indonesia seperti isi laporan lainnya. Angka yang tidak diberikan platform tidak ditulis. */
export function performanceBlock(r: SocialMonth): string {
  const part = (s: Sum) => (s.days < r.days ? ` (${s.days} dari ${r.days} hari tercatat)` : "");
  const lines: string[] = [];
  for (const a of r.accounts) {
    lines.push(`${a.platform} ${a.handle}`);
    if (a.followers) {
      const { value, date, change, since } = a.followers;
      const move = change === null ? "" : change === 0 ? `, tidak berubah sejak ${day(since)}` : `, ${change > 0 ? "naik" : "turun"} ${nf(Math.abs(change))} sejak ${day(since)}`;
      lines.push(`- Pengikut: ${nf(value)} per ${day(date)}${move}`);
    }
    if (a.views) lines.push(`- Tayangan akun: ${nf(a.views.total)}${part(a.views)}`);
    if (a.interactions) lines.push(`- Interaksi akun: ${nf(a.interactions.total)}${part(a.interactions)}`);
    if (a.window) lines.push(`- 30 hari sampai ${day(a.window.until)}: ${pair(a.window.views, a.window.interactions)}`);
    const p = pair(a.posts.views, a.posts.interactions);
    if (a.posts.count) lines.push(`- Konten terbit: ${a.posts.count}${p ? `, menghasilkan ${p}` : ""}`);
    lines.push("");
  }
  if (r.top.length) {
    const byId = new Map(r.accounts.map((a) => [a.id, a]));
    lines.push("Konten dengan interaksi tertinggi");
    r.top.forEach((p, i) => lines.push(`${i + 1}. ${oneLine(p.caption, 90) || "Tanpa caption"} (${byId.get(p.account_id)!.platform}, ${day(dayOf(p.posted_at))}): ${pair(p.views, p.interactions)}${p.url ? `\n   ${p.url}` : ""}`));
    lines.push("");
  }
  if (r.takenAt) lines.push(`Sumber: statistik platform, diambil ${day(dayOf(r.takenAt))}.`);
  return lines.join("\n").trim();
}

/** Tempat bagian angka di tulisan AI. */
export const NUMBERS_MARK = "[ANGKA]";

/** Ganti penanda dengan bagian angka. Bila AI lupa menulis penandanya, bagian itu ditambahkan di akhir. */
export function insertNumbers(body: string, block: string): string {
  const at = body.indexOf(NUMBERS_MARK);
  if (at < 0) return `${body.trim()}\n\nPerforma media sosial\n${block}`;
  const rest = body.slice(at + NUMBERS_MARK.length).replaceAll(NUMBERS_MARK, "");
  return `${body.slice(0, at).trimEnd()}\n${block}\n\n${rest.trimStart()}`.trim();
}

const NUMBER = /\d+(?:[.,]\d+)*(?:\s?(?:%|persen|ribu|rb|juta|jt)(?![\p{L}]))?/giu;
const plain = (s: string) => s.toLowerCase().replace(/[.,](?=\d{3}(?!\d))/g, "").replace(/\s/g, "").replace("persen", "%");

/** Angka besar atau persentase di `text` yang tidak ada di `facts`: kemungkinan karangan atau hitungan AI, untuk diperiksa tim. */
export function strayNumbers(text: string, facts: string): string[] {
  const known = new Set((facts.match(NUMBER) ?? []).map(plain));
  const odd = (text.match(NUMBER) ?? []).filter((x) => (/\D$/.test(x) || Number(plain(x)) >= 100) && !known.has(plain(x)));
  return [...new Set(odd.map((x) => x.trim()))].slice(0, 5);
}

// ---------- Konten terbaik ----------

export type BestPost = Post & { platform: string; ratio: number };

/** Brand Studio Narta milik klien. Lebih dari satu: akunnya dipasangkan ke klien, jadi tidak diketahui kontennya milik brand mana. */
export const clientBrands = (conn: DB, clientId: number) =>
  conn.prepare(
    "SELECT brand_id FROM projects WHERE client_id=? AND agency='NRT' AND brand_id IS NOT NULL UNION SELECT id FROM brands WHERE client_id=? AND agency='NRT'",
  ).pluck().all(clientId, clientId) as number[];

/**
 * Konten 90 hari terakhir yang interaksinya jauh di atas konten biasa di akunnya sendiri. Dibandingkan dengan median
 * akun, bukan angka mentah, supaya akun besar tidak selalu menang. Kosong bila datanya belum cukup.
 */
export function bestPosts(conn: DB, u: Viewer, clientId: number, now = new Date()): BestPost[] {
  if (clientBrands(conn, clientId).length > 1) return [];
  const since = new Date(now.getTime() - BEST_DAYS * DAY).toISOString();
  const read = conn.prepare(
    `SELECT id, account_id, type, caption, url, posted_at, views, likes, comments, shares, saves, interactions, stats_at FROM social_posts
     WHERE account_id=? AND gone=0 AND posted_at>=? AND interactions IS NOT NULL AND COALESCE(type,'')<>'story' ORDER BY interactions`,
  );
  // Konten yang sama di beberapa platform cukup satu contoh, dari platform yang hasilnya paling baik.
  const seen = new Set<string>();
  return clientAccounts(conn, u, clientId, todayWIB(now)).flatMap((a) => {
    const rows = read.all(a.id, since) as Post[];
    if (rows.length < MIN_POSTS) return [];
    const mid = Math.floor(rows.length / 2);
    const median = rows.length % 2 ? rows[mid].interactions! : (rows[mid - 1].interactions! + rows[mid].interactions!) / 2;
    return rows.map((p) => ({ ...p, platform: platformName(a.platform), ratio: p.interactions! / Math.max(1, median) }));
  }).filter((p) => p.ratio >= BEST_RATIO && p.caption?.trim()).sort((x, y) => y.ratio - x.ratio)
    .filter((p) => { const k = oneLine(p.caption, 80).toLowerCase(); return !seen.has(k) && seen.add(k); }).slice(0, BEST_LIMIT);
}

const when = (at: string) => new Date(at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", weekday: "long", hour: "2-digit", minute: "2-digit" });

/** Untuk prompt AI; null = belum ada yang bisa dipelajari. */
export function bestText(posts: BestPost[]): string | null {
  if (posts.length === 0) return null;
  return posts.map((p, i) =>
    `${i + 1}. ${p.platform} ${TYPES[p.type ?? ""] ?? ""}, ${when(p.posted_at)} WIB: ${pair(p.views, p.interactions)}, ${p.ratio.toLocaleString("id-ID", { maximumFractionDigits: 1 })} kali konten biasa di akun ini.\n   Caption: ${oneLine(p.caption, 400)}`,
  ).join("\n");
}

// ---------- Alat baca Sora ----------

type Chat = { kind: "proyek" | "brand" | "umum"; projectId: number | null; brandId?: number | null };
type Result = { text: string; error: boolean };
const fail = (text: string): Result => ({ text, error: true });
const NO_PROJECT = "Proyek tidak ditemukan atau tidak bisa diakses pengguna ini.";

/** insight_media_sosial: satu klien (lewat proyeknya) di satu bulan, atau ringkasan semua akun di chat umum. */
export function readSocial(conn: DB, u: Viewer, chat: Chat, input: Record<string, unknown>, now = new Date()): Result {
  if (!maySeeSocial(u)) return fail("Pengguna ini tidak punya akses ke insight media sosial (khusus Studio Narta).");
  const code = typeof input.kode_proyek === "string" ? input.kode_proyek.trim().slice(0, 40) : "";
  const today = todayWIB(now);
  if (!code && !chat.projectId) {
    // Chat brand terikat satu brand: daftar semua klien tidak boleh masuk ke sana.
    if (chat.kind !== "umum") return fail("Isi kode_proyek dari proyek brand ini.");
    const all = socialAccounts(conn, u, today);
    if (!all.length) return { text: "Belum ada akun media sosial yang dipasangkan ke klien.", error: false };
    return {
      text: `Insight sekitar 30 hari terakhir per akun (menu Media sosial). "-" = tidak diberikan platform. Untuk angka per bulan dan konten terbaik, panggil lagi dengan kode_proyek.\n${all.map((a) => {
        const n = (v: number | null | undefined) => (v == null ? "-" : nf(v));
        return `- ${a.client ?? "Internal Studio Narta"} | ${platformName(a.platform)} ${handle(a)} | pengikut ${n(a.stats?.followers)} (perubahan ${n(a.stats?.gained)}) | tayangan ${n(a.stats?.views)} | jangkauan ${n(a.stats?.reach)} | interaksi ${n(a.stats?.interactions)}${a.statsAt ? ` | diambil ${dayOf(a.statsAt)}` : " | belum ada data"}`;
      }).join("\n")}`,
      error: false,
    };
  }
  const p = conn.prepare(`SELECT id, client_id, brand_id, agency, title FROM projects WHERE ${code ? "code=? COLLATE NOCASE" : "id=?"}`).get(code || chat.projectId) as
    { id: number; client_id: number; brand_id: number | null; agency: string; title: string } | undefined;
  if (!p || (u.agency !== "ALL" && p.agency !== u.agency)) return fail(NO_PROJECT);
  if (p.agency !== "NRT") return fail("Insight media sosial hanya ada untuk proyek Studio Narta.");
  if (chat.kind !== "umum" && chat.brandId && p.brand_id && p.brand_id !== chat.brandId) return fail("Proyek ini milik brand lain. Tanyakan di chat umum.");
  const month = typeof input.bulan === "string" && input.bulan ? input.bulan : today.slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail("Format bulan harus YYYY-MM.");
  const accounts = clientAccounts(conn, u, p.client_id, today);
  if (!accounts.length) return { text: `Belum ada akun media sosial yang dipasangkan ke klien proyek "${p.title}".`, error: false };
  const r = socialMonth(conn, accounts, month, now);
  const best = bestText(bestPosts(conn, u, p.client_id, now));
  return {
    text: `${r ? `Insight ${monthName(month)}:\n${performanceBlock(r)}` : `Belum ada angka tersimpan untuk ${monthName(month)}.`}\n\nKonten terbaik 90 hari terakhir dibanding konten biasa di akunnya:\n${best ?? "Data belum cukup untuk dibandingkan."}`,
    error: false,
  };
}

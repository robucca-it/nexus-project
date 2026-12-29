// Hitungan laporan klien, dipakai bersama oleh tampilan web (lib/ui/ReportPoster.tsx, berjalan di peramban supaya bisa
// disaring per akun) dan PDF (lib/pdfReport.ts). Murni: tanpa database, tanpa AI.
import { m, type T } from "./i18n.ts";
import type { MonthAccount } from "./socialInsight.ts";
import { compact } from "./ticks.ts";

export type ReportAccount = Omit<MonthAccount, "id" | "prev"> & { prev?: MonthAccount["prev"] };
/** account = urutan akunnya di `accounts`. Isian opsional tidak ada di laporan yang disimpan sebelum 29 Des 2026 malam. */
export type ReportTop = {
  caption: string; account: number; date: string; url: string | null; views: number | null; interactions: number;
  post?: number; type?: string | null; likes?: number | null; comments?: number | null; shares?: number | null; saves?: number | null;
};
export type ReportSocial = { days: number; takenAt: string | null; accounts: ReportAccount[]; top: ReportTop[] };
export type ReportData = { tasks: { done: number; total: number }; social: ReportSocial | null };

export type Metric = "followers" | "views" | "reach" | "interactions";
export const REPORT_METRICS: Record<Metric, string> = { followers: m("Pengikut", "Followers"), views: m("Tayangan", "Views"), reach: m("Jangkauan", "Reach"), interactions: m("Interaksi", "Engagements") };
export const POST_TYPES: Record<string, string> = { image: m("Gambar", "Image"), video: "Video", reel: "Reels", album: "Carousel", story: "Story", text: m("Teks", "Text"), link: m("Tautan", "Link") };
const WEEKDAYS = [m("Senin", "Monday"), m("Selasa", "Tuesday"), m("Rabu", "Wednesday"), m("Kamis", "Thursday"), m("Jumat", "Friday"), m("Sabtu", "Saturday"), m("Minggu", "Sunday")];
/** 0 = Senin. */
export const weekday = (i: number, t: T) => t(WEEKDAYS[i]);

const total = (v: number[]) => v.reduce((a, b) => a + b, 0);
const pct = (n: number, t: T) => `${Math.abs(n).toLocaleString(t.locale, { maximumFractionDigits: 1 })}%`;
/** " (+3,5%)", atau kosong bila membulat menjadi 0%. */
const byPct = (n: number, t: T, sign: boolean) => (Math.abs(n) < 0.05 ? "" : ` (${sign ? (n > 0 ? "+" : "-") : ""}${pct(n, t)})`);
/** Akun yang dihitung; null = semua. */
const chosen = (s: ReportSocial, only: number | null) => (only === null ? s.accounts : [s.accounts[only]]);

/** Angka satu bulan satu akun. Jangkauan harian tidak boleh dijumlah (orang yang sama terhitung berkali-kali). */
export function accountValue(a: ReportAccount, k: Metric): number | null {
  if (k === "followers") return a.followers?.value ?? null;
  return k === "reach" ? null : a[k]?.total ?? a.window?.[k] ?? null;
}

/** Nama platform; ditambah nama akun bila klien punya lebih dari satu akun di platform itu. */
export function accountName(s: ReportSocial, i: number): string {
  const a = s.accounts[i];
  return s.accounts.some((x, n) => n !== i && x.platform === a.platform) ? `${a.platform} ${a.handle}` : a.platform;
}

// ---------- Indikator ----------

export type ReportKpi = { key: "followers" | "views" | "interactions" | "rate" | "posts" | "tasks"; label: string; value: number; text: string; change: { up: boolean; text: string } | null; note: string | null };

/** Rata-rata per hari dibanding bulan sebelumnya. null bila hari tercatatnya belum cukup untuk dibandingkan dengan jujur. */
function versusPrev(list: ReportAccount[], k: "views" | "interactions"): number | null {
  if (!list.length || !list.every((a) => a[k] && a[k].days >= 7 && a.prev?.[k] && a.prev[k].days >= 20)) return null;
  const now = total(list.map((a) => a[k]!.total / a[k]!.days)), before = total(list.map((a) => a.prev![k]!.total / a.prev![k]!.days));
  return before > 0 ? (now / before - 1) * 100 : null;
}

const rateOf = (list: ReportAccount[]) => {
  const both = list.flatMap((a) => { const v = accountValue(a, "views"), i = accountValue(a, "interactions"); return v && i !== null ? [{ v, i }] : []; });
  return both.length ? { n: both.length, value: (total(both.map((x) => x.i)) / total(both.map((x) => x.v))) * 100 } : null;
};

/** Indikator utama. Akun yang angkanya tidak diberikan platform tidak dihitung nol: jumlah akun yang dihitung disebut. */
export function reportKpis(d: ReportData, t: T, only: number | null = null): ReportKpi[] {
  if (!d.social) return d.tasks.total ? [{ key: "tasks", label: t("Tugas selesai", "Tasks completed"), value: d.tasks.done, text: `${d.tasks.done}/${d.tasks.total}`, change: null, note: null }] : [];
  const out: ReportKpi[] = [];
  const accounts = chosen(d.social, only);
  const part = (n: number) => (n < accounts.length ? t(`${n} dari ${accounts.length} akun`, `${n} of ${accounts.length} accounts`) : null);
  const f = accounts.filter((a) => a.followers);
  if (f.length) {
    const moved = f.filter((a) => a.followers!.change !== null);
    const change = total(moved.map((a) => a.followers!.change!)), base = total(moved.map((a) => a.followers!.value)) - change, value = total(f.map((a) => a.followers!.value));
    out.push({
      key: "followers", label: t("Pengikut", "Followers"), value, text: compact(value, t.lang),
      change: change && base > 0 ? { up: change > 0, text: `${change > 0 ? "+" : "-"}${Math.abs(change).toLocaleString(t.locale)}${byPct((change / base) * 100, t, false)}` } : null,
      note: moved.length && moved.length < f.length ? [...new Set(moved.map((a) => a.platform))].join(", ") : part(f.length),
    });
  }
  for (const [key, label] of [["views", t("Tayangan", "Views")], ["interactions", t("Interaksi", "Engagements")]] as const) {
    const got = accounts.filter((a) => accountValue(a, key) !== null);
    if (!got.length) continue;
    const value = total(got.map((a) => accountValue(a, key)!)), change = versusPrev(got, key);
    const windowed = [...new Set(got.filter((a) => !a[key]).map((a) => a.platform))];
    out.push({
      key, label, value, text: compact(value, t.lang),
      change: change === null ? null : { up: change >= 0, text: `${change >= 0 ? "+" : "-"}${pct(change, t)}` },
      note: [part(got.length), change === null ? null : t("rata-rata harian dari bulan lalu", "daily average vs last month"), windowed.length ? t(`${windowed.join(", ")}: 30 hari terakhir`, `${windowed.join(", ")}: last 30 days`) : null].filter(Boolean).join(" · ") || null,
    });
  }
  const rate = rateOf(accounts);
  if (rate) out.push({ key: "rate", label: t("Tingkat interaksi", "Engagement rate"), value: rate.value, text: pct(rate.value, t), change: null, note: t("interaksi dibagi tayangan", "engagements divided by views") });
  if (out.length < 4) { const n = total(accounts.map((a) => a.posts.count)); out.push({ key: "posts", label: t("Konten terbit", "Published posts"), value: n, text: compact(n, t.lang), change: null, note: null }); }
  return out;
}

// ---------- Grafik ----------

export type SeriesPoint = { date: string; value: number; parts: { account: number; value: number }[] };
const points = (a: ReportAccount, k: Metric) => a.daily.flatMap((d) => (d[k] === null ? [] : [{ date: d.date, value: d[k] }]));

/**
 * Garis harian gabungan. Hanya hari yang tercatat di SEMUA akun yang ikut, supaya garisnya tidak jatuh karena satu akun
 * kosong; akun yang membuat lebih dari 40% hari hilang tidak diikutkan.
 */
export function reportSeries(s: ReportSocial, k: Metric, only: number | null = null): { points: SeriesPoint[]; accounts: number[] } {
  const list = s.accounts.map((a, account) => ({ account, at: new Map(points(a, k).map((p) => [p.date, p.value])) }))
    .filter((x) => (only === null || x.account === only) && x.at.size > 1).sort((a, b) => b.at.size - a.at.size || a.account - b.account);
  if (!list.length) return { points: [], accounts: [] };
  let dates = [...list[0].at.keys()];
  const used = [list[0]];
  for (const x of list.slice(1)) {
    const both = dates.filter((d) => x.at.has(d));
    if (both.length >= 2 && both.length >= list[0].at.size * 0.6) { dates = both; used.push(x); }
  }
  used.sort((a, b) => a.account - b.account);
  return {
    accounts: used.map((x) => x.account),
    points: dates.map((date) => { const parts = used.map((x) => ({ account: x.account, value: x.at.get(date)! })); return { date, parts, value: total(parts.map((p) => p.value)) }; }),
  };
}

export const reportMetrics = (s: ReportSocial, only: number | null = null) => (Object.keys(REPORT_METRICS) as Metric[]).filter((k) => reportSeries(s, k, only).points.length > 1);

/** Satu kalimat di bawah judul grafik. */
export function seriesLine(p: SeriesPoint[], k: Metric, t: T, date: (iso: string) => string): string {
  const nf = (n: number) => Math.round(n).toLocaleString(t.locale);
  if (k === "followers") {
    const a = p[0].value, b = p.at(-1)!.value;
    if (a === b) return t(`Tetap ${nf(b)} pengikut.`, `Steady at ${nf(b)} followers.`);
    const by = a > 0 ? byPct((b / a - 1) * 100, t, true) : "";
    return t(`${b > a ? "Naik" : "Turun"} dari ${nf(a)} ke ${nf(b)}${by}.`, `${b > a ? "Up" : "Down"} from ${nf(a)} to ${nf(b)}${by}.`);
  }
  const max = p.reduce((a, b) => (b.value > a.value ? b : a));
  return t(`Rata-rata ${nf(total(p.map((x) => x.value)) / p.length)} per hari, tertinggi ${nf(max.value)} pada ${date(max.date)}.`, `${nf(total(p.map((x) => x.value)) / p.length)} per day on average, peaking at ${nf(max.value)} on ${date(max.date)}.`);
}

/** Bagian tiap akun. Jangkauan tidak bisa dijumlah, jadi memakai tayangan. */
export function accountShares(s: ReportSocial, k: Metric): { metric: Metric; rows: { account: number; value: number | null; pct: number }[] } {
  const metric = ([k === "reach" ? "views" : k, "followers"] as Metric[]).find((x) => s.accounts.some((a) => (accountValue(a, x) ?? 0) > 0)) ?? "followers";
  const values = s.accounts.map((a) => accountValue(a, metric)), sum = total(values.map((v) => v ?? 0));
  return { metric, rows: values.map((value, account) => ({ account, value, pct: sum ? ((value ?? 0) / sum) * 100 : 0 })) };
}

/** Urutan tetap untuk warna akun: yang paling banyak pengikutnya lebih dulu, tidak berubah saat disaring. */
export function accountRank(s: ReportSocial): number[] {
  const order = s.accounts.map((a, i) => ({ i, k: [accountValue(a, "followers") ?? -1, accountValue(a, "interactions") ?? -1] })).sort((x, y) => y.k[0] - x.k[0] || y.k[1] - x.k[1] || x.i - y.i);
  return s.accounts.map((_, i) => order.findIndex((o) => o.i === i));
}

/** Rata-rata per hari dalam seminggu; null bila belum ada dua minggu data. */
export function weekdayAverages(s: ReportSocial, k: Metric, only: number | null = null): { metric: Metric; avg: number[]; best: number } | null {
  for (const metric of [k === "followers" ? "views" : k, "views", "interactions", "reach"] as Metric[]) {
    const p = reportSeries(s, metric, only).points;
    if (p.length < 14) continue;
    const avg = Array.from({ length: 7 }, (_, i) => { const v = p.filter((x) => (new Date(`${x.date}T00:00:00Z`).getUTCDay() + 6) % 7 === i).map((x) => x.value); return v.length ? total(v) / v.length : 0; });
    if (Math.max(...avg) > 0) return { metric, avg, best: avg.indexOf(Math.max(...avg)) };
  }
  return null;
}

/** Interaksi dibagi tayangan satu konten. */
export const postRate = (p: ReportTop, t: T) => (p.views ? pct((p.interactions / p.views) * 100, t) : null);

// ---------- Poin utama ----------

/** focus = yang disorot di halaman web saat poinnya diketuk. */
export type Insight = { text: string; focus: { metric?: Metric; account?: number; post?: number } | null };

/** Poin utama dihitung kode dari angka laporan, bukan tulisan AI. */
export function reportInsights(d: ReportData, t: T): Insight[] {
  const out: Insight[] = [];
  const nf = (n: number) => Math.round(n).toLocaleString(t.locale);
  const s = d.social;
  if (s) {
    const moved = s.accounts.map((a, i) => ({ i, a, by: a.followers?.change ?? 0 })).filter((x) => x.by !== 0).sort((x, y) => Math.abs(y.by) - Math.abs(x.by));
    if (moved.length) {
      const { a, i, by } = moved[0], name = accountName(s, i);
      out.push({ text: t(`Pengikut ${name} ${by > 0 ? "bertambah" : "berkurang"} ${nf(Math.abs(by))} menjadi ${nf(a.followers!.value)}.`, `${name} ${by > 0 ? "gained" : "lost"} ${nf(Math.abs(by))} followers, now ${nf(a.followers!.value)}.`), focus: { metric: "followers", account: s.accounts.length > 1 ? i : undefined } });
    }
    const share = accountShares(s, "interactions"), known = share.rows.filter((r) => r.value), lead = share.rows.reduce((a, b) => (b.pct > a.pct ? b : a));
    if (share.metric === "interactions" && known.length > 1) out.push({ text: t(`${accountName(s, lead.account)} menyumbang ${pct(Math.round(lead.pct), t)} dari seluruh interaksi.`, `${accountName(s, lead.account)} drove ${pct(Math.round(lead.pct), t)} of all engagements.`), focus: { metric: "interactions", account: lead.account } });
    const w = weekdayAverages(s, "views");
    if (w) out.push({ text: t(`${weekday(w.best, t)} adalah hari terkuat, rata-rata ${nf(w.avg[w.best])} ${t(REPORT_METRICS[w.metric]).toLowerCase()}.`, `${weekday(w.best, t)} is the strongest day, averaging ${nf(w.avg[w.best])} ${t(REPORT_METRICS[w.metric]).toLowerCase()}.`), focus: { metric: w.metric } });
    if (s.top.length) out.push({ text: t(`Konten terbaik di ${accountName(s, s.top[0].account)} meraih ${nf(s.top[0].interactions)} interaksi.`, `The top post on ${accountName(s, s.top[0].account)} earned ${nf(s.top[0].interactions)} engagements.`), focus: { post: 0 } });
    const posts = total(s.accounts.map((a) => a.posts.count));
    if (posts) out.push({ text: t(`${posts} konten terbit${d.tasks.total ? `, ${d.tasks.done} dari ${d.tasks.total} tugas selesai` : ""}.`, `${posts} ${posts === 1 ? "post" : "posts"} published${d.tasks.total ? `, ${d.tasks.done} of ${d.tasks.total} tasks completed` : ""}.`), focus: null });
  } else if (d.tasks.total) out.push({ text: t(`${d.tasks.done} dari ${d.tasks.total} tugas selesai.`, `${d.tasks.done} of ${d.tasks.total} tasks completed.`), focus: null });
  return out;
}

// ---------- Teks ----------

export type ReportBlock = { t: "paragraf"; text: string } | { t: "daftar"; items: string[]; numbered: boolean };
export type ReportSection = { title: string | null; blocks: ReportBlock[]; chart: boolean };

const prose = (s: ReportSection | undefined, max: number) => {
  const text = s?.blocks.every((b) => b.t === "paragraf") ? s.blocks.map((b) => (b.t === "paragraf" ? b.text : "")).join("\n") : "";
  return text && text.length <= max ? text : null;
};

/** Bagian teks yang pendek menempati tempatnya di poster (pembuka, catatan, langkah berikutnya); sisanya tampil utuh di bawah. */
export function posterText(sections: ReportSection[]): { lead: string | null; note: string | null; next: string[] | null; rest: ReportSection[] } {
  const first = sections[0] && !sections[0].chart && (!sections[0].title || /ringkasan|summary/i.test(sections[0].title)) ? sections[0] : undefined;
  const chart = sections.find((s) => s.chart), plan = sections.findLast((s) => /rencana|langkah|next/i.test(s.title ?? ""));
  const lead = prose(first, 260), note = prose(chart, 260);
  const items = plan?.blocks.flatMap((b) => (b.t === "daftar" ? b.items : [b.text])) ?? [];
  const next = items.length && items.length <= 4 && items.every((i) => i.length <= 140) ? items : null;
  return { lead, note, next, rest: sections.filter((s) => s.blocks.length && !(lead && s === first) && !(note && s === chart) && !(next && s === plan)) };
}

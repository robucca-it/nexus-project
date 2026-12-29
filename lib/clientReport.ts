// Laporan bulanan klien: teksnya draf AI yang disunting tim, angkanya milik aplikasi. Angka disimpan bersama
// laporannya (reports.data) supaya grafik di web, PDF, dan pembacaan AI selalu membicarakan angka yang sama.
// Dipakai lib/ui/ReportView.tsx (web), lib/pdfReport.ts (PDF), dan alat Sora `pdf_laporan`.
import { canAccess } from "./access.ts";
import type { ToolChat, ToolDef, ToolResult, ToolUser } from "./assistantTools.ts";
import type { Agency } from "./config.ts";
import type { DB } from "./db.ts";
import { m, makeT, type T } from "./i18n.ts";
import { attachReportPdf } from "./pdfDocs.ts";
import { hideCodes } from "./projectNames.ts";
import { clientAccounts, oneLine, socialMonth, type MonthAccount } from "./socialInsight.ts";
import { todayWIB } from "./util.ts";

/** account = urutan akunnya di `accounts` (warna dan nama). */
export type ReportTop = { caption: string; account: number; date: string; url: string | null; views: number | null; interactions: number };
export type ReportData = {
  tasks: { done: number; total: number };
  social: { days: number; takenAt: string | null; accounts: Omit<MonthAccount, "id">[]; top: ReportTop[] } | null;
};
type Who = { id: number; agency: Agency | "ALL"; role?: "admin" | "staff" };
export type ReportProject = { id: number; agency: string; client_id: number };

/** Tempat grafik di teks laporan. Tim boleh memindahkannya; bila dihapus, grafik tampil di bagiannya sendiri. */
export const CHART_MARK = "[Grafik media sosial]";
const PERF = "Performa media sosial";
export const isPeriod = (s: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

// ---------- Angka ----------

export function reportTasks(conn: DB, projectId: number, period: string) {
  return conn.prepare("SELECT title, status FROM tasks WHERE project_id=? AND (due_date IS NULL OR substr(due_date,1,7)=?)").all(projectId, period) as { title: string; status: string }[];
}

export function reportData(conn: DB, u: Who, p: ReportProject, period: string, now = new Date()): ReportData {
  const tasks = reportTasks(conn, p.id, period);
  const month = p.agency === "NRT" ? socialMonth(conn, clientAccounts(conn, u, p.client_id, todayWIB(now)), period, now) : null;
  return {
    tasks: { done: tasks.filter((t) => t.status === "selesai").length, total: tasks.length },
    social: month && {
      days: month.days, takenAt: month.takenAt && todayWIB(new Date(month.takenAt)),
      accounts: month.accounts.map(({ id: _, ...a }) => a),
      top: month.top.map((t) => ({ caption: oneLine(t.caption, 90), account: month.accounts.findIndex((a) => a.id === t.account_id), date: todayWIB(new Date(t.posted_at)), url: t.url, views: t.views, interactions: t.interactions! })),
    },
  };
}

export type ReportKpi = { key: "followers" | "views" | "interactions" | "posts" | "tasks"; label: string; value: number; of?: number; note: string | null };
const signed = (n: number, loc: string) => `${n > 0 ? "+" : ""}${n.toLocaleString(loc)}`;

/** Indikator utama. Akun yang angkanya tidak diberikan platform tidak dihitung nol: jumlah akun yang dihitung disebut. */
export function reportKpis(d: ReportData, t: T): ReportKpi[] {
  const out: ReportKpi[] = [];
  const accounts = d.social?.accounts ?? [];
  const part = (n: number) => (n < accounts.length ? t(`${n} dari ${accounts.length} akun`, `${n} of ${accounts.length} accounts`) : null);
  const sum = (key: "views" | "interactions", label: string) => {
    const got = accounts.flatMap((a) => { const v = a[key]?.total ?? a.window?.[key] ?? null; return v === null ? [] : [{ v, window: !a[key], platform: a.platform }]; });
    if (!got.length) return;
    const w = [...new Set(got.filter((g) => g.window).map((g) => g.platform))];
    out.push({ key, label, value: got.reduce((s, g) => s + g.v, 0), note: [part(got.length), w.length ? t(`${w.join(", ")}: 30 hari terakhir`, `${w.join(", ")}: last 30 days`) : null].filter(Boolean).join(" · ") || null });
  };
  const f = accounts.filter((a) => a.followers);
  if (f.length) {
    const moved = f.filter((a) => a.followers!.change !== null);
    const change = moved.length === f.length ? t(`${signed(moved.reduce((s, a) => s + a.followers!.change!, 0), t.locale)} bulan ini`, `${signed(moved.reduce((s, a) => s + a.followers!.change!, 0), t.locale)} this month`)
      : moved.slice(0, 2).map((a) => `${a.platform} ${signed(a.followers!.change!, t.locale)}`).join(", ");
    out.push({ key: "followers", label: t("Pengikut", "Followers"), value: f.reduce((s, a) => s + a.followers!.value, 0), note: change || part(f.length) });
  }
  sum("views", t("Tayangan", "Views"));
  sum("interactions", t("Interaksi", "Engagements"));
  if (accounts.length) out.push({ key: "posts", label: t("Konten terbit", "Published posts"), value: accounts.reduce((s, a) => s + a.posts.count, 0), note: null });
  if (d.tasks.total) out.push({ key: "tasks", label: t("Tugas selesai", "Tasks completed"), value: d.tasks.done, of: d.tasks.total, note: null });
  return out;
}

export type Metric = "views" | "reach" | "interactions" | "followers";
export const REPORT_METRICS: Record<Metric, string> = { views: m("Tayangan", "Views"), reach: m("Jangkauan", "Reach"), interactions: m("Interaksi", "Engagements"), followers: m("Pengikut", "Followers") };
export const metricPoints = (a: Pick<MonthAccount, "daily">, k: Metric) => a.daily.flatMap((d) => (d[k] === null ? [] : [{ date: d.date, value: d[k] }]));

// ---------- Teks ----------

export type ReportBlock = { t: "paragraf"; text: string } | { t: "daftar"; items: string[]; numbered: boolean };
export type ReportSection = { title: string | null; blocks: ReportBlock[]; chart: boolean };

const SLOT = "\u0000";
/** Daftar angka yang ditulis kode di laporan sebelum ada grafik (performanceBlock). */
const OLD_BLOCK = new RegExp(`^${PERF}\\n[\\s\\S]*?^Sumber: statistik platform, diambil [^\\n]*\\.$`, "m");
const ITEM = /^\s*(?:[-•*]|(\d{1,2})[.)])\s+(.*)$/;
const bare = (s: string) => s.replace(/^#{1,4}\s+/, "").replace(/^\*\*(.+?)\*\*:?$/, "$1").replace(/:$/, "").trim();

/** Teks laporan menjadi bagian berjudul. Judul = baris pendek setelah baris kosong yang langsung diikuti isinya. */
export function reportSections(body: string, charts: boolean): ReportSection[] {
  let text = body.replace(/\r\n?/g, "\n");
  const at = text.indexOf(CHART_MARK);
  // Menempel di bawah baris sebelumnya supaya judul bagiannya tetap dikenali.
  text = at >= 0 ? `${text.slice(0, at).trimEnd()}\n${SLOT}\n${text.slice(at + CHART_MARK.length).replaceAll(CHART_MARK, "")}` : charts ? text.replace(OLD_BLOCK, () => `${PERF}\n${SLOT}\n`) : text;
  const out: ReportSection[] = [];
  const here = () => { if (!out.length) out.push({ title: null, blocks: [], chart: false }); return out.at(-1)!; };
  const lines = text.split("\n").map((l) => l.trimEnd());
  let fresh = true; // baris sebelumnya kosong
  for (const [n, line] of lines.entries()) {
    if (!line.trim()) { fresh = true; continue; }
    if (line === SLOT) { here().chart = true; fresh = true; continue; }
    const marked = /^(#{1,4}\s|\*\*.+\*\*:?$)/.test(line);
    const next = lines[n + 1]?.trim();
    if (marked || bare(line).toLowerCase() === PERF.toLowerCase() || (fresh && next && line.length <= 60 && !ITEM.test(line) && !/[.!?,;]$/.test(line))) {
      out.push({ title: bare(line), blocks: [], chart: false });
      fresh = false;
      continue;
    }
    const { blocks } = here(), last = blocks.at(-1), item = line.match(ITEM);
    if (item) {
      const numbered = item[1] !== undefined;
      if (last?.t === "daftar" && last.numbered === numbered) last.items.push(item[2]);
      else blocks.push({ t: "daftar", items: [item[2]], numbered });
    } else if (last && !fresh) {
      if (last.t === "daftar") last.items[last.items.length - 1] += `\n${line.trim()}`;
      else last.text += `\n${line}`;
    } else blocks.push({ t: "paragraf", text: line });
    fresh = false;
  }
  if (!charts) return out.map((s) => ({ ...s, chart: false })).filter((s) => s.title || s.blocks.length);
  // Grafik tampil tepat setelah bagian pertama (Ringkasan), bukan di ujung laporan.
  let i = out.findIndex((s) => s.chart);
  if (i < 0) i = out.findIndex((s) => s.title?.toLowerCase() === PERF.toLowerCase());
  const [perf] = i < 0 ? [{ title: PERF, blocks: [], chart: true }] : out.splice(i, 1);
  out.splice(Math.min(i < 0 ? out.length : i, out.findIndex((s) => s.title) + 1 || out.length), 0, { ...perf, chart: true });
  return out.filter((s) => s.title || s.blocks.length || s.chart);
}

// ---------- Baca ----------

export type ClientReport = { id: number; period: string; created: string; agency: Agency; project: string; client: string; body: string; data: ReportData; sections: ReportSection[] };
type Row = { id: number; period: string; body: string; data: string | null; created_at: string; project_id: number; agency: Agency; client_id: number; title: string; client: string };
const SELECT = `SELECT r.id, r.period, r.body, r.data, r.created_at, r.project_id, p.agency, p.client_id, p.title, c.name AS client
  FROM reports r JOIN projects p ON p.id=r.project_id JOIN clients c ON c.id=p.client_id`;

function toReport(conn: DB, u: Who, r: Row): ClientReport {
  const data = r.data ? (JSON.parse(r.data) as ReportData) : reportData(conn, u, { id: r.project_id, agency: r.agency, client_id: r.client_id }, r.period);
  const body = hideCodes(conn, r.agency, r.body);
  return { id: r.id, period: r.period, created: todayWIB(new Date(`${r.created_at.replace(" ", "T")}Z`)), agency: r.agency, project: hideCodes(conn, r.agency, r.title), client: r.client, body, data, sections: reportSections(body, data.social !== null) };
}

/** null = tidak ada atau bukan divisinya (tidak dibedakan). */
export function getReport(conn: DB, u: Who, id: number): ClientReport | null {
  const r = conn.prepare(`${SELECT} WHERE r.id=?`).get(id) as Row | undefined;
  return r && canAccess(u, r.agency) ? toReport(conn, u, r) : null;
}

/** Laporan satu proyek, terbaru dahulu. Pemanggil sudah memastikan proyeknya boleh dilihat. */
export const projectReports = (conn: DB, u: Who, projectId: number): ClientReport[] =>
  (conn.prepare(`${SELECT} WHERE r.project_id=? ORDER BY r.period DESC`).all(projectId) as Row[]).filter((r) => canAccess(u, r.agency)).map((r) => toReport(conn, u, r));

export const reportTitle = (r: { client: string; period: string }) => `Laporan ${r.client} ${makeT("id").month(r.period)}`;

// ---------- Alat Sora ----------

export const REPORT_TOOL: ToolDef = {
  name: "pdf_laporan",
  description:
    "PDF laporan bulanan klien berisi grafik dan indikator (pengikut, tayangan, interaksi, konten terbaik) beserta teks laporannya. Pakai setiap kali pengguna meminta laporan bulanan atau laporan performa seorang klien sebagai file, termasuk dari WhatsApp. Laporan yang sudah ada dikirim apa adanya; bila belum ada, drafnya langsung disusun. Tidak menimpa laporan yang sudah ada: untuk menyusun ulang, pakai siapkan_draf jenis laporan.",
  input_schema: {
    type: "object",
    properties: { kode_proyek: { type: "string", description: "Dari cari_proyek. Boleh kosong di chat proyek." }, bulan: { type: "string", description: "YYYY-MM. Bawaan: bulan ini." } },
  },
};

/** Menyusun dan menyimpan draf bila laporan periode itu belum ada; mengembalikan angka karangan AI yang perlu diperiksa. */
export type DraftReport = (conn: DB, u: Who, projectId: number, period: string) => Promise<{ stray: string[] }>;
const draftNow: DraftReport = async (...a) => (await import("./reportDraft.ts")).draftNewReport(...a);
const fail = (text: string): ToolResult => ({ text, error: true });

export async function sendReport(conn: DB, u: ToolUser, chat: ToolChat, input: unknown, now = new Date(), draft: DraftReport = draftNow): Promise<ToolResult> {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const code = typeof i.kode_proyek === "string" ? i.kode_proyek.trim().slice(0, 40) : "";
  const today = todayWIB(now);
  const period = typeof i.bulan === "string" && i.bulan ? i.bulan : today.slice(0, 7);
  if (!isPeriod(period)) return fail("Format bulan harus YYYY-MM.");
  if (period > today.slice(0, 7)) return fail("Bulan itu belum berjalan.");
  if (!code && !chat.projectId) return fail("Isi kode_proyek (cari dengan cari_proyek).");
  const p = conn.prepare(`SELECT id, agency, brand_id FROM projects WHERE ${code ? "code=? COLLATE NOCASE" : "id=?"}`).get(code || chat.projectId) as { id: number; agency: string; brand_id: number | null } | undefined;
  if (!p || !canAccess(u, p.agency)) return fail("Proyek tidak ditemukan atau tidak bisa diakses pengguna ini.");
  // Chat proyek/brand terlihat seluruh divisinya dan terikat satu brand.
  if (chat.kind === "proyek" && p.id !== chat.projectId) return fail("Chat ini milik proyek lain. Minta laporannya di chat umum.");
  if (chat.kind === "brand" && p.brand_id !== chat.brandId) return fail("Proyek ini bukan milik brand di chat ini. Minta laporannya di chat umum.");
  const find = () => conn.prepare("SELECT id FROM reports WHERE project_id=? AND period=?").pluck().get(p.id, period) as number | undefined;
  let id = find(), fresh = "";
  if (!id) {
    // Tulisan AI yang belum dibaca siapa pun tidak langsung masuk grup yang mungkin berisi klien.
    if (conn.prepare("SELECT 1 FROM wa_group_chats WHERE chat_id=?").get(chat.chatId)) return fail("Laporan bulan itu belum dibuat. Di grup, Sora hanya mengirim laporan yang sudah ada. Minta pengguna membuatnya lewat chat pribadi dengan Sora atau di web, lalu memeriksanya.");
    const { stray } = await draft(conn, u, p.id, period);
    id = find();
    fresh = ` Teksnya baru saja disusun AI dan belum ditinjau: minta pengguna memeriksanya sebelum diteruskan ke klien; teks diubah di halaman proyek, bagian Laporan klien.${stray.length ? ` Angka ini tidak ada di data dan harus diperiksa: ${stray.join("; ")}.` : ""}`;
  }
  const r = id ? getReport(conn, u, id) : null;
  if (!r) return fail("Laporan gagal disiapkan.");
  const a = attachReportPdf(conn, u, chat, r.id, reportTitle(r), r.agency);
  if (!a.ok) return fail(a.error);
  const taken = r.data.social ? (r.data.social.takenAt ? ` Angka media sosial diambil ${r.data.social.takenAt}.` : "") : r.agency === "NRT" ? " Belum ada angka media sosial tersimpan untuk bulan itu, jadi PDF tidak memuat grafiknya." : "";
  const holes = [...new Set(r.body.replaceAll(CHART_MARK, "").match(/\[[^\]\n]{3,80}\]/g))]; // penanda draf, mis. "[isi data insight]"
  const blank = holes.length ? ` Teksnya masih memuat bagian yang belum diisi, sebutkan ke pengguna: ${holes.join(", ")}.` : "";
  return { text: `PDF "${reportTitle(r)}" sudah jadi dan ${chat.whatsapp ? "dikirim sebagai file di chat WhatsApp ini, tepat setelah jawabanmu" : "tampil sebagai kartu di bawah jawabanmu"}.${taken}${blank}${fresh}`, error: false };
}

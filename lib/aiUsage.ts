// Pemakaian dan pagu biaya AI. Sumbernya tabel ai_logs (satu baris per panggilan AI).
// Biaya di sini PERKIRAAN: token yang tercatat dikali harga daftar per model. Tagihan resmi ada
// di Claude Console; selisih kecil mungkin terjadi (mis. percobaan yang ditolak lalu dialihkan
// ke model cadangan hanya tercatat untuk model yang akhirnya menjawab).
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import { getSetting, setSetting, type DB } from "./db.ts";
import { todayWIB } from "./util.ts";
import { m } from "./i18n.ts";

/**
 * Harga daftar USD per 1 juta token (input, output, baca cache), Claude API, dicatat 2026-11-03.
 * Perbarui bila harga berubah. Baca cache yang tidak dicatat = 0,1 x input (harga umum).
 */
const PRICES: Record<string, [input: number, output: number, cacheRead?: number]> = {
  "claude-fable-5-2": [8, 40, 0.2],
  "claude-fable-5-1": [10, 50],
  "claude-fable-5": [10, 50],
  "claude-opus-5-5": [4, 20, 0.2],
  "claude-opus-5": [5, 25],
  "claude-opus-4-8": [5, 25],
  "claude-opus-4-7": [5, 25],
  "claude-sonnet-5-5": [2, 10, 0.1],
  "claude-sonnet-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};
// Model yang tidak dikenal dihitung dengan harga termahal supaya pagu tidak terlewati diam-diam.
const UNKNOWN_PRICE: [number, number] = [10, 50];
// Kunci terpanjang dulu: "claude-opus-5-5" tidak boleh terbaca sebagai "claude-opus-5".
const PRICE_KEYS = Object.keys(PRICES).sort((a, b) => b.length - a.length);
/** Menulis cache (masa simpan 5 menit) ditagih 1,25 x harga input. */
const CACHE_WRITE_FACTOR = 1.25;

/**
 * Perkiraan biaya satu atau beberapa panggilan. inputTokens = token input yang tidak dari cache
 * (sesuai usage.input_tokens API); token cache dihitung terpisah.
 */
export function estimateUsd(model: string | null, inputTokens: number, outputTokens: number, cacheRead = 0, cacheWrite = 0): number {
  const key = model ? PRICE_KEYS.find((k) => model === k || model.startsWith(`${k}-`)) : undefined;
  const [pin, pout, pread] = key ? PRICES[key] : UNKNOWN_PRICE;
  return (inputTokens * pin + outputTokens * pout + cacheRead * (pread ?? pin * 0.1) + cacheWrite * pin * CACHE_WRITE_FACTOR) / 1_000_000;
}

/** Pagu bawaan sebelum super admin mengaturnya sendiri. */
export const DEFAULT_BUDGET_USD = 50;
const MAX_BUDGET_USD = 10_000;
const BUDGET_KEY = "ai_budget_usd";

export function getBudget(conn: DB): number {
  const raw = getSetting(conn, BUDGET_KEY);
  const n = Number(raw);
  return raw !== undefined && Number.isFinite(n) && n > 0 ? n : DEFAULT_BUDGET_USD;
}

export function setBudget(conn: DB, raw: unknown, userId: number): { ok: true } | { ok: false; error: string } {
  const n = typeof raw === "string" && /^\d{1,5}([.,]\d{1,6})?$/.test(raw.trim()) ? Number(raw.trim().replace(",", ".")) : NaN;
  if (!Number.isFinite(n) || n < 1 || n > MAX_BUDGET_USD) return { ok: false, error: m(`Batas anggaran harus berupa angka 1 sampai ${MAX_BUDGET_USD.toLocaleString("id-ID")} (USD).`, `The budget limit must be between 1 and ${MAX_BUDGET_USD.toLocaleString("en-US")} (USD).`) };
  setSetting(conn, BUDGET_KEY, String(n), userId);
  return { ok: true };
}

export type UsageRow = { key: string; calls: number; failed: number; input: number; output: number; cacheRead: number; usd: number };
export type Usage = { month: string; calls: number; failed: number; usd: number; byFeature: UsageRow[]; byUser: UsageRow[] };

/** Pemakaian satu bulan kalender WIB ("YYYY-MM"), dirinci per fitur dan per orang. */
export function monthUsage(conn: DB, month: string): Usage {
  const rows = conn
    .prepare(
      `SELECT l.feature, COALESCE(u.name, 'Akun terhapus') AS user, l.model, COUNT(*) AS calls, SUM(l.ok = 0) AS failed,
              COALESCE(SUM(l.input_tokens), 0) AS input, COALESCE(SUM(l.output_tokens), 0) AS output,
              COALESCE(SUM(l.cache_read_tokens), 0) AS cache_read, COALESCE(SUM(l.cache_write_tokens), 0) AS cache_write
       FROM ai_logs l LEFT JOIN users u ON u.id = l.user_id
       WHERE strftime('%Y-%m', l.created_at, '+7 hours') = ?
       GROUP BY l.feature, l.user_id, l.model`,
    )
    .all(month) as { feature: string; user: string; model: string | null; calls: number; failed: number; input: number; output: number; cache_read: number; cache_write: number }[];
  const total: Usage = { month, calls: 0, failed: 0, usd: 0, byFeature: [], byUser: [] };
  const features = new Map<string, UsageRow>();
  const users = new Map<string, UsageRow>();
  const add = (m: Map<string, UsageRow>, key: string, r: (typeof rows)[number], usd: number) => {
    const x = m.get(key) ?? { key, calls: 0, failed: 0, input: 0, output: 0, cacheRead: 0, usd: 0 };
    // input = semua token masuk (dari cache maupun tidak), supaya angka di tabel tetap sebanding.
    x.calls += r.calls; x.failed += r.failed; x.input += r.input + r.cache_read + r.cache_write; x.output += r.output; x.cacheRead += r.cache_read; x.usd += usd;
    m.set(key, x);
  };
  for (const r of rows) {
    const usd = estimateUsd(r.model, r.input, r.output, r.cache_read, r.cache_write);
    total.calls += r.calls; total.failed += r.failed; total.usd += usd;
    add(features, r.feature, r, usd);
    add(users, r.user, r, usd);
  }
  const sorted = (m: Map<string, UsageRow>) => [...m.values()].sort((a, b) => b.usd - a.usd || b.calls - a.calls || a.key.localeCompare(b.key));
  total.byFeature = sorted(features);
  total.byUser = sorted(users);
  return total;
}

/** Keadaan pagu bulan berjalan (WIB). `over` = panggilan AI baru harus ditolak. */
export function budgetState(conn: DB, now = new Date()): { month: string; spentUsd: number; budgetUsd: number; over: boolean } {
  const month = todayWIB(now).slice(0, 7);
  const spentUsd = monthUsage(conn, month).usd;
  const budgetUsd = getBudget(conn);
  return { month, spentUsd, budgetUsd, over: spentUsd >= budgetUsd };
}

export type AiErrorRow = { at: string; feature: string; user: string | null; error: string };

/** Kegagalan AI terbaru (waktu dalam WIB), untuk mendiagnosis tanpa membuka server. */
export function recentErrors(conn: DB, limit = 10): AiErrorRow[] {
  return conn
    .prepare(
      `SELECT strftime('%Y-%m-%d %H:%M', l.created_at, '+7 hours') AS at, l.feature, u.name AS user, COALESCE(l.error, '') AS error
       FROM ai_logs l LEFT JOIN users u ON u.id = l.user_id WHERE l.ok = 0 ORDER BY l.id DESC LIMIT ?`,
    )
    .all(limit) as AiErrorRow[];
}

/** Nama fitur AI untuk ditampilkan; kunci yang belum terdaftar ditampilkan apa adanya. */
export const AI_FEATURE_LABELS: Record<string, string> = {
  lead_extract: m("Brief dari percakapan", "Brief from conversation"),
  lead_extract_file: m("Brief dari PDF/gambar", "Brief from PDF/image"),
  task_plan: m("Tugas dari lingkup pekerjaan", "Tasks from scope"),
  content_caption: m("Caption konten", "Content captions"),
  content_strategy: m("Strategi konten", "Content strategy"),
  content_plan: m("Rencana konten bulanan", "Monthly content plan"),
  content_package: m("Paket per konten", "Content package"),
  comment_replies: m("Draf balasan komentar", "Comment reply drafts"),
  revision_summary: m("Ringkasan revisi klien", "Client revision summary"),
  monthly_report: m("Draf laporan bulanan", "Monthly report draft"),
  assistant_chat: m("Sora (percakapan)", "Sora (conversation)"),
  rab_structure: m("Draf kerangka RAB", "BOQ outline draft"),
  purchase_list: m("Draf daftar pembelian", "Procurement list draft"),
  concept_directions: m("Arah konsep moodboard", "Moodboard concept directions"),
  deck_outline: m("Kerangka presentasi", "Presentation outline"),
  media_prompt: m("Prompt gambar dan video", "Image and video prompts"),
  media_brand: m("Gambar, video, dan 3D (acuan brand)", "Images, video, and 3D (brand reference)"),
  media_context: m("Gambar dan video (membaca obrolan)", "Images and video (reading the conversation)"),
  media_check: m("Pemeriksaan papan material", "Material board checks"),
  brand_memory_proposal: m("Usulan Brand Memory", "Brand Memory suggestions"),
  brand_cards_file: m("Kartu brand dari dokumen", "Brand cards from documents"),
};

export const fmtUsd = (n: number) => `US$ ${n.toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

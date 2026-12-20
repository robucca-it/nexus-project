// Generate gambar dan video per proyek. Antreannya milik penyedia (lib/mediaProvider.ts): app hanya
// mencatat job, menanyakan status saat halaman Generate terbuka, lalu menyimpan hasil sebagai berkas
// proyek di object storage. Tidak ada proses worker sendiri.
//
// Biaya: sebelum dikirim, harga permintaan ditanyakan ke penyedia (tidak ditagih) dan dicatat sebagai
// est_usd. Job yang sedang berjalan atau selesai dihitung ke pagu media bulan itu; yang gagal atau
// dibatalkan sebelum diproses tidak. Angkanya perkiraan harga daftar: tagihan resmi ada di penyedia.
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import { randomBytes } from "node:crypto";
import { getSetting, setSetting, type DB } from "./db.ts";
import { MediaError, MediaRetry, type MediaProvider } from "./mediaProvider.ts";
import type { ObjectStore } from "./storage.ts";
import { todayWIB } from "./util.ts";

export const MAX_PROMPT = 2000;
/** Job aktif (antre, diproses, disimpan) per orang dan seluruh aplikasi. */
export const MAX_ACTIVE_PER_USER = 3;
export const MAX_ACTIVE_TOTAL = 8;
/** Satu permintaan di atas harga ini ditolak, berapa pun sisa pagunya. */
export const MAX_JOB_USD = 5;
/** Hasil diunduh ke memori server sebelum disimpan, jadi dibatasi (server 1 GB). */
export const MAX_RESULT_BYTES = 100 * 1024 * 1024;
const MAX_ATTEMPTS = 5;
// Job yang tidak selesai dalam sehari dianggap hilang; hasil di penyedia pun bisa sudah kedaluwarsa.
const STALE_HOURS = 24;

export type MediaKind = "image" | "video";
export type MediaModel = {
  key: string;
  label: string;
  kind: MediaKind;
  /** Jalur model di penyedia. */
  endpoint: string;
  /** Butuh gambar acuan dari berkas proyek. */
  source: boolean;
  /** Rasio yang ditawarkan; null = mengikuti gambar acuan. */
  ratios: readonly string[] | null;
  /** Durasi video (detik) yang ditawarkan. */
  durations: readonly number[] | null;
  /** Bisa membuat suara (video). */
  audio: boolean;
  note: string;
  /** Tidak ditawarkan lagi; tetap di daftar supaya riwayat lama masih berlabel. */
  retired?: true;
  /**
   * Bila penyedia tidak bisa memperkirakan harga endpoint ini (mis. butuh ukuran gambar acuan),
   * harga = perkiraan TERTINGGI dari endpoint lain bertarif sama untuk tiap rasio yang bisa terpilih.
   */
  priceVia?: { endpoint: string; ratios: readonly string[] };
};

const RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "4:5"] as const;

/**
 * Model yang ditawarkan. Parameter tiap model mengikuti skema masukan di halaman modelnya di fal.ai
 * (dibaca 2026-12-14). Menambah model = menambah baris di sini dan cabang di `inputFor`.
 */
export const MEDIA_MODELS: readonly MediaModel[] = [
  { key: "nb3", label: "Gambar dari teks (Nano Banana 3)", kind: "image", endpoint: "google/nano-banana-3", source: false, ratios: RATIOS, durations: null, audio: false, note: "Satu gambar 1K dari deskripsi. Model terbaru; harga dihitung per token, kira-kira US$ 0,05 per gambar." },
  { key: "nb3-edit", label: "Ubah gambar (Nano Banana 3)", kind: "image", endpoint: "google/nano-banana-3/edit", source: true, ratios: null, durations: null, audio: false, note: "Mengubah satu gambar dari Berkas proyek mengikuti instruksi; rasio ikut gambar asal." },
  // Dipensiunkan 14 Des 2026: fal belum memberi perkiraan harga dan harga daftarnya bukan per gambar, jadi tidak bisa dibatasi pagu.
  { key: "nb2", label: "Gambar dari teks (Nano Banana 2)", kind: "image", endpoint: "fal-ai/nano-banana-2", source: false, ratios: RATIOS, durations: null, audio: false, note: "Satu gambar 1K dari deskripsi.", retired: true },
  { key: "nb2-edit", label: "Ubah gambar (Nano Banana 2)", kind: "image", endpoint: "fal-ai/nano-banana-2/edit", source: true, ratios: null, durations: null, audio: false, note: "Mengubah satu gambar dari Berkas proyek mengikuti instruksi; rasio ikut gambar asal." },
  { key: "kling26-t2v", label: "Video dari teks (Kling 2.6 Pro)", kind: "video", endpoint: "fal-ai/kling-video/v2.6/pro/text-to-video", source: false, ratios: ["16:9", "9:16", "1:1"], durations: [5, 10], audio: true, note: "Video 5 atau 10 detik dari deskripsi." },
  { key: "kling26-i2v", label: "Video dari gambar (Kling 2.6 Pro)", kind: "video", endpoint: "fal-ai/kling-video/v2.6/pro/image-to-video", source: true, ratios: null, durations: [5, 10], audio: true, note: "Menggerakkan satu gambar dari Berkas proyek; rasio ikut gambar." },
  { key: "sd25-t2v", label: "Video dari teks (Seedance 2.5, ±US$ 0,47/detik)", kind: "video", endpoint: "bytedance/seedance-2.5/us/text-to-video", source: false, ratios: ["16:9", "9:16", "1:1"], durations: [5, 10], audio: true, note: "Video 720p 5 atau 10 detik dari deskripsi. Jauh lebih mahal dari Kling: kira-kira US$ 0,47 per detik." },
  { key: "sd25-i2v", label: "Video dari gambar (Seedance 2.5, ±US$ 0,47/detik)", kind: "video", endpoint: "bytedance/seedance-2.5/us/image-to-video", source: true, ratios: null, durations: [5, 10], audio: true, note: "Menggerakkan satu gambar dari Berkas proyek, 720p; rasio ikut gambar. Kira-kira US$ 0,47 per detik.",
    // fal: "quantity_unavailable" untuk endpoint ini (14 Des 2026). Tarif token sama dengan teks ke video
    // menurut halaman model fal; rasio otomatis dipilih dari 6 rasio ini.
    priceVia: { endpoint: "bytedance/seedance-2.5/us/text-to-video", ratios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] } },
];

export const mediaModel = (key: unknown): MediaModel | undefined => MEDIA_MODELS.find((m) => m.key === key);
/** Model yang bisa dipilih untuk permintaan baru. */
export const OFFERED_MODELS: readonly MediaModel[] = MEDIA_MODELS.filter((m) => !m.retired);

export type MediaParams = { ratio?: string; duration?: number; audio?: boolean };

/** Badan permintaan untuk penyedia. `sourceUrl` = URL unduh sementara gambar acuan. */
export function inputFor(m: MediaModel, prompt: string, p: MediaParams, sourceUrl: string | null): Record<string, unknown> {
  switch (m.key) {
    case "nb3":
    case "nb2":
      return { prompt, aspect_ratio: p.ratio, num_images: 1, resolution: "1K" };
    case "nb3-edit":
    case "nb2-edit":
      return { prompt, image_urls: [sourceUrl], num_images: 1, resolution: "1K" };
    case "kling26-t2v":
      return { prompt, duration: String(p.duration), aspect_ratio: p.ratio, generate_audio: p.audio === true };
    case "kling26-i2v":
      return { prompt, start_image_url: sourceUrl, duration: String(p.duration), generate_audio: p.audio === true };
    case "sd25-t2v":
      return { prompt, duration: String(p.duration), aspect_ratio: p.ratio, resolution: "720p", generate_audio: p.audio === true };
    case "sd25-i2v":
      return { prompt, image_url: sourceUrl, duration: String(p.duration), resolution: "720p", generate_audio: p.audio === true };
    default:
      throw new MediaError("Model nggak dikenal.");
  }
}

/** Perkiraan biaya satu permintaan (USD). Gagal tertutup: galat penyedia diteruskan. */
export async function estimateFor(provider: MediaProvider, m: MediaModel, input: Record<string, unknown>): Promise<number> {
  if (!m.priceVia) return provider.estimate(m.endpoint, input);
  const { endpoint, ratios } = m.priceVia;
  const base: Record<string, unknown> = { ...input };
  delete base.image_url;
  delete base.end_image_url;
  const prices = await Promise.all(ratios.map((aspect_ratio) => provider.estimate(endpoint, { ...base, aspect_ratio })));
  return Math.max(...prices);
}

// ---- Pagu

export const DEFAULT_MEDIA_BUDGET_USD = 30;
const MAX_BUDGET_USD = 10_000;
const BUDGET_KEY = "media_budget_usd";
export const COUNTED = "('queued','running','saving','done')";
export const ACTIVE = "('queued','running','saving')";

export function getMediaBudget(conn: DB): number {
  const raw = getSetting(conn, BUDGET_KEY);
  const n = Number(raw);
  return raw !== undefined && Number.isFinite(n) && n > 0 ? n : DEFAULT_MEDIA_BUDGET_USD;
}

export function setMediaBudget(conn: DB, raw: unknown, userId: number): { ok: true } | { ok: false; error: string } {
  const n = typeof raw === "string" && /^\d{1,5}([.,]\d{1,2})?$/.test(raw.trim()) ? Number(raw.trim().replace(",", ".")) : NaN;
  if (!Number.isFinite(n) || n < 1 || n > MAX_BUDGET_USD) return { ok: false, error: `Pagu harus angka 1 sampai ${MAX_BUDGET_USD.toLocaleString("id-ID")} (USD).` };
  setSetting(conn, BUDGET_KEY, String(n), userId);
  return { ok: true };
}

export type MediaUsage = { month: string; spentUsd: number; budgetUsd: number; over: boolean; images: number; videos: number; failed: number };

/** Pemakaian satu bulan kalender WIB ("YYYY-MM"; bawaan bulan berjalan) terhadap pagu media. */
export function mediaUsage(conn: DB, month = todayWIB().slice(0, 7)): MediaUsage {
  const r = conn
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN status IN ${COUNTED} THEN est_usd END), 0) AS spent,
              COALESCE(SUM(status IN ${COUNTED} AND kind='image'), 0) AS images,
              COALESCE(SUM(status IN ${COUNTED} AND kind='video'), 0) AS videos,
              COALESCE(SUM(status='failed'), 0) AS failed
       FROM media_jobs WHERE strftime('%Y-%m', created_at, '+7 hours') = ?`,
    )
    .get(month) as { spent: number; images: number; videos: number; failed: number };
  // Biaya dari proyek yang sudah dihapus tetap dihitung (lib/projectDelete.ts).
  for (const c of conn.prepare("SELECT kind, jobs, est_usd FROM media_spend_carry WHERE month=?").all(month) as { kind: string; jobs: number; est_usd: number }[]) {
    r.spent += c.est_usd;
    if (c.kind === "image") r.images += c.jobs;
    else r.videos += c.jobs;
  }
  const budgetUsd = getMediaBudget(conn);
  return { month, spentUsd: r.spent, budgetUsd, over: r.spent >= budgetUsd, images: r.images, videos: r.videos, failed: r.failed };
}

// ---- Job

export type MediaJob = {
  id: number; kind: MediaKind; model: string; prompt: string; params: MediaParams; status: "queued" | "running" | "saving" | "done" | "failed" | "cancelled";
  est_usd: number; file_id: number | null; file_name: string | null; file_mime: string | null; source_name: string | null; error: string | null; user: string | null; created_on: string; created_time: string;
};

const parseParams = (raw: string): MediaParams => {
  try {
    const v = JSON.parse(raw) as MediaParams;
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
};

/** Job satu proyek, terbaru dulu. Berkas hasil hanya disertakan bila sudah siap dan belum dihapus. */
export function listJobs(conn: DB, projectId: number, limit = 40): MediaJob[] {
  const rows = conn
    .prepare(
      `SELECT j.id, j.kind, j.model, j.prompt, j.params, j.status, j.est_usd, f.id AS file_id, f.name AS file_name, f.mime AS file_mime, s.name AS source_name, j.error, u.name AS user,
              date(j.created_at, '+7 hours') AS created_on, strftime('%H:%M', j.created_at, '+7 hours') AS created_time
       FROM media_jobs j LEFT JOIN users u ON u.id=j.user_id
       LEFT JOIN files f ON f.id=j.file_id AND f.status='ready'
       LEFT JOIN files s ON s.id=j.source_file_id
       WHERE j.project_id=? ORDER BY j.id DESC LIMIT ?`,
    )
    .all(projectId, limit) as (Omit<MediaJob, "params"> & { params: string })[];
  return rows.map((r) => ({ ...r, params: parseParams(r.params) }));
}

export const activeJobs = (conn: DB, projectId: number): number =>
  conn.prepare(`SELECT COUNT(*) FROM media_jobs WHERE project_id=? AND status IN ${ACTIVE}`).pluck().get(projectId) as number;

/** Gambar proyek yang bisa dijadikan acuan (JPG, PNG, WebP), terbaru dulu. */
export function sourceImages(conn: DB, projectId: number, limit = 200): { id: number; name: string }[] {
  return conn
    .prepare("SELECT id, name FROM files WHERE project_id=? AND status='ready' AND mime IN ('image/jpeg','image/png','image/webp') ORDER BY id DESC LIMIT ?")
    .all(projectId, limit) as { id: number; name: string }[];
}

type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });
const usd = (n: number) => `US$ ${n.toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Buat job dan kirim ke penyedia. Urutannya: periksa masukan, tanya harga, cadangkan pagu (satu
 * transaksi dengan pemeriksaan batas), baru kirim. Bila pengiriman gagal, job ditandai gagal dan
 * cadangannya lepas. Pemanggil sudah memastikan user boleh mengakses proyeknya.
 */
export async function createJob(
  conn: DB,
  store: ObjectStore,
  provider: MediaProvider,
  p: { projectId: number; userId: number; model: unknown; prompt: string | null; ratio?: string | null; duration?: number | null; audio?: boolean; sourceFileId?: number | null; board?: boolean; contentId?: number | null; request?: string | null },
): Promise<{ ok: true; id: number; estUsd: number } | Fail> {
  const m = mediaModel(p.model);
  if (!m || m.retired) return fail("Pilih jenis yang tersedia.");
  const prompt = (p.prompt ?? "").replace(/\r\n?/g, "\n").trim();
  if (prompt.length < 3) return fail("Tulis deskripsinya dulu.");
  if (prompt.length > MAX_PROMPT) return fail(`Deskripsi kepanjangan (maks ${MAX_PROMPT} karakter).`);
  const params: MediaParams = {};
  if (m.ratios) {
    if (!p.ratio || !m.ratios.includes(p.ratio)) return fail("Pilih rasio yang tersedia.");
    params.ratio = p.ratio;
  }
  if (m.durations) {
    if (!p.duration || !m.durations.includes(p.duration)) return fail("Pilih durasi yang tersedia.");
    params.duration = p.duration;
  }
  if (m.audio && p.audio) params.audio = true;
  if (p.contentId != null && !conn.prepare("SELECT 1 FROM content_items WHERE id=? AND project_id=?").get(p.contentId, p.projectId)) return fail("Kontennya nggak ketemu.");

  let sourceId: number | null = null;
  let sourceUrl: string | null = null;
  if (m.source) {
    const src = p.sourceFileId
      ? (conn.prepare("SELECT id, object_key FROM files WHERE id=? AND project_id=? AND status='ready' AND mime IN ('image/jpeg','image/png','image/webp')").get(p.sourceFileId, p.projectId) as { id: number; object_key: string } | undefined)
      : undefined;
    if (!src) return fail("Pilih gambar acuan dulu (JPG, PNG, atau WebP).");
    sourceId = src.id;
    // Penyedia mengunduh gambar acuan lewat URL sementara; satu jam cukup untuk antrean yang wajar.
    sourceUrl = await store.presignGet(src.object_key, 3600);
  }

  // Pemeriksaan murah dulu, supaya pagu yang sudah habis tidak memicu panggilan ke penyedia.
  const pre = mediaUsage(conn);
  if (pre.over) return fail(`Pagu generate bulan ini (${usd(pre.budgetUsd)}) udah habis.`);

  const input = inputFor(m, prompt, params, sourceUrl);
  let est: number;
  try {
    est = await estimateFor(provider, m, input);
  } catch (e) {
    if (e instanceof MediaError || e instanceof MediaRetry) return fail(e.message);
    throw e;
  }
  if (est > MAX_JOB_USD) return fail(`Estimasinya ${usd(est)}, lewat batas ${usd(MAX_JOB_USD)} per permintaan.`);

  const reserved = conn
    .transaction((): { ok: true; id: number } | Fail => {
      const u = mediaUsage(conn);
      if (u.spentUsd + est > u.budgetUsd) return fail(`Permintaan ini (${usd(est)}) melebihi sisa pagu (${usd(Math.max(0, u.budgetUsd - u.spentUsd))}).`);
      const mine = conn.prepare(`SELECT COUNT(*) FROM media_jobs WHERE user_id=? AND status IN ${ACTIVE}`).pluck().get(p.userId) as number;
      if (mine >= MAX_ACTIVE_PER_USER) return fail(`Kamu masih punya ${mine} permintaan yang jalan. Tunggu salah satunya selesai.`);
      const all = conn.prepare(`SELECT COUNT(*) FROM media_jobs WHERE status IN ${ACTIVE}`).pluck().get() as number;
      if (all >= MAX_ACTIVE_TOTAL) return fail("Antrean lagi penuh. Coba lagi beberapa menit lagi.");
      const info = conn
        .prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, params, source_file_id, est_usd, board, content_id, request) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .run(p.projectId, p.userId, m.kind, m.key, prompt, JSON.stringify(params), sourceId, est, p.board && m.kind === "image" ? 1 : 0, p.contentId ?? null, p.request?.trim().slice(0, 1000) || null);
      return { ok: true, id: Number(info.lastInsertRowid) };
    })
    .immediate();
  if (!reserved.ok) return reserved;

  try {
    const s = await provider.submit(m.endpoint, input);
    conn.prepare("UPDATE media_jobs SET request_id=?, status_url=?, response_url=?, cancel_url=?, polled_at=datetime('now') WHERE id=?").run(s.requestId, s.statusUrl, s.responseUrl, s.cancelUrl, reserved.id);
  } catch (e) {
    const msg = e instanceof MediaError || e instanceof MediaRetry ? e.message : "Gagal kirim ke penyedia.";
    finish(conn, reserved.id, "failed", msg);
    if (!(e instanceof MediaError || e instanceof MediaRetry)) console.error("[media] kirim gagal:", e);
    return fail(msg);
  }
  return { ok: true, id: reserved.id, estUsd: est };
}

function finish(conn: DB, id: number, status: "failed" | "cancelled", error: string | null) {
  conn.prepare(`UPDATE media_jobs SET status=?, error=?, finished_at=datetime('now') WHERE id=? AND status IN ${ACTIVE}`).run(status, error ? error.slice(0, 500) : null, id);
}

/** Jenis berkas dari isinya (bukan dari header penyedia): hanya format yang memang ditampilkan app. */
export function sniffMedia(b: Uint8Array): { mime: string; ext: string } | null {
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  if (b.length < 16) return null;
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { mime: "image/png", ext: "png" };
  if (at(0, 0xff, 0xd8, 0xff)) return { mime: "image/jpeg", ext: "jpg" };
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return { mime: "image/webp", ext: "webp" };
  if (at(4, 0x66, 0x74, 0x79, 0x70)) return { mime: "video/mp4", ext: "mp4" };
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return { mime: "video/webm", ext: "webm" };
  return null;
}

type JobRow = { id: number; project_id: number; user_id: number | null; kind: MediaKind; status: string; request_id: string | null; status_url: string | null; response_url: string | null; file_id: number | null; attempts: number; board: number };

/**
 * Majukan satu job: tanya status ke penyedia, dan bila selesai unduh hasilnya lalu simpan sebagai
 * berkas proyek. Aman dipanggil bersamaan dari beberapa tab: hanya satu pemanggil yang memenangkan
 * klaim 'saving'. Baris berkas dibuat 'pending' sebelum objeknya ditulis (aturan lib/files.ts), jadi
 * tidak ada objek tanpa catatan bila proses berhenti di tengah.
 */
export async function syncJob(conn: DB, store: ObjectStore, provider: MediaProvider, id: number): Promise<void> {
  const j = conn.prepare(`SELECT id, project_id, user_id, kind, status, request_id, status_url, response_url, file_id, attempts, board FROM media_jobs WHERE id=? AND status IN ${ACTIVE}`).get(id) as JobRow | undefined;
  if (!j) return;
  if (conn.prepare(`SELECT 1 FROM media_jobs WHERE id=? AND created_at < datetime('now','-${STALE_HOURS} hours')`).get(id)) {
    return finish(conn, id, "failed", "Nggak selesai dalam sehari. Biaya mungkin tetap ditagih, cek dasbor penyedia.");
  }
  if (!j.request_id || !j.status_url || !j.response_url) {
    // Dicadangkan tetapi tidak pernah tercatat terkirim (proses berhenti di tengah pengiriman).
    if (conn.prepare("SELECT 1 FROM media_jobs WHERE id=? AND created_at < datetime('now','-2 minutes')").get(id)) finish(conn, id, "failed", "Kirim ke penyedia nggak selesai.");
    return;
  }
  // Jangan menanyai penyedia lebih sering dari tiap beberapa detik per job; klaim 'saving' yang macet diambil alih setelah 5 menit.
  const fresh = conn.prepare(`SELECT 1 FROM media_jobs WHERE id=? AND polled_at > datetime('now', ?)`).get(id, j.status === "saving" ? "-5 minutes" : "-3 seconds");
  if (fresh) return;

  if (j.status !== "saving") {
    let st;
    try {
      st = await provider.status(j.status_url);
    } catch (e) {
      // Gangguan saat bertanya status tidak mengubah nasib job di penyedia: coba lagi di putaran berikutnya.
      if (e instanceof MediaError) return finish(conn, id, "failed", e.message);
      if (!(e instanceof MediaRetry)) console.error(`[media] status job ${id}:`, e);
      conn.prepare(`UPDATE media_jobs SET polled_at=datetime('now') WHERE id=? AND status IN ${ACTIVE}`).run(id);
      return;
    }
    if (st.state === "failed") return finish(conn, id, "failed", st.error);
    if (st.state !== "done") {
      conn.prepare("UPDATE media_jobs SET status=?, polled_at=datetime('now') WHERE id=? AND status IN ('queued','running')").run(st.state, id);
      return;
    }
  }
  try {
    const claim = conn
      .prepare("UPDATE media_jobs SET status='saving', polled_at=datetime('now') WHERE id=? AND (status IN ('queued','running') OR (status='saving' AND polled_at <= datetime('now','-5 minutes')))")
      .run(id);
    if (claim.changes !== 1) return;

    const url = await provider.result(j.response_url, j.kind);
    const got = await provider.download(url, MAX_RESULT_BYTES);
    const type = sniffMedia(got.bytes);
    if (!type || !type.mime.startsWith(`${j.kind}/`)) throw new MediaError("Berkas hasil dari penyedia bukan format yang didukung.");
    const name = `AI ${j.kind === "image" ? "gambar" : "video"} ${id}.${type.ext}`;

    // Percobaan ulang memakai baris dan kunci yang sama (put menimpa), jadi tidak ada objek ganda.
    let fileId = j.file_id && conn.prepare("SELECT 1 FROM files WHERE id=? AND status='pending'").get(j.file_id) ? j.file_id : null;
    let key: string;
    if (fileId) {
      key = conn.prepare("SELECT object_key FROM files WHERE id=?").pluck().get(fileId) as string;
      conn.prepare("UPDATE files SET name=?, mime=?, size_bytes=? WHERE id=?").run(name, type.mime, got.bytes.byteLength, fileId);
    } else {
      key = `projects/${j.project_id}/${randomBytes(16).toString("hex")}`;
      fileId = conn.transaction(() => {
        const info = conn.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, uploaded_by, board) VALUES (?,?,?,?,?,?,?)").run(j.project_id, name, key, type.mime, got.bytes.byteLength, j.user_id, j.board && type.mime.startsWith("image/") ? 1 : 0);
        conn.prepare("UPDATE media_jobs SET file_id=? WHERE id=?").run(Number(info.lastInsertRowid), id);
        return Number(info.lastInsertRowid);
      })();
    }
    await store.put(key, got.bytes, { mime: type.mime, filename: name });
    conn.transaction(() => {
      conn.prepare("UPDATE files SET status='ready' WHERE id=?").run(fileId);
      conn.prepare("UPDATE media_jobs SET status='done', error=NULL, finished_at=datetime('now') WHERE id=? AND status='saving'").run(id);
    })();
  } catch (e) {
    if (e instanceof MediaError) return finish(conn, id, "failed", e.message);
    // Sementara (jaringan, penyedia, storage): kembali ke 'running' supaya dicoba lagi, sampai batas percobaan.
    if (!(e instanceof MediaRetry)) console.error(`[media] job ${id}:`, e);
    if (j.attempts + 1 >= MAX_ATTEMPTS) return finish(conn, id, "failed", "Hasilnya gagal diambil. Biaya mungkin tetap ditagih.");
    conn.prepare(`UPDATE media_jobs SET attempts=attempts+1, status=CASE WHEN status='saving' THEN 'running' ELSE status END, polled_at=datetime('now') WHERE id=? AND status IN ${ACTIVE}`).run(id);
  }
}

/** Majukan job aktif (terlama dulu). `projectId` null = semua proyek. Mengembalikan jumlah yang masih aktif di lingkup itu. */
export async function syncJobs(conn: DB, store: ObjectStore, provider: MediaProvider, projectId: number | null, limit = MAX_ACTIVE_TOTAL): Promise<number> {
  const ids = (projectId === null
    ? conn.prepare(`SELECT id FROM media_jobs WHERE status IN ${ACTIVE} ORDER BY polled_at LIMIT ?`).pluck().all(limit)
    : conn.prepare(`SELECT id FROM media_jobs WHERE project_id=? AND status IN ${ACTIVE} ORDER BY polled_at LIMIT ?`).pluck().all(projectId, limit)) as number[];
  for (const id of ids) await syncJob(conn, store, provider, id);
  return projectId === null ? (conn.prepare(`SELECT COUNT(*) FROM media_jobs WHERE status IN ${ACTIVE}`).pluck().get() as number) : activeJobs(conn, projectId);
}

/**
 * Batalkan job yang masih antre di penyedia. Job yang sudah diproses tidak bisa dibatalkan (dan tetap
 * ditagih), jadi dibiarkan berjalan.
 */
export async function cancelJob(conn: DB, provider: MediaProvider, projectId: number, id: number): Promise<{ ok: true } | Fail> {
  const j = conn.prepare("SELECT status, cancel_url FROM media_jobs WHERE id=? AND project_id=?").get(id, projectId) as { status: string; cancel_url: string | null } | undefined;
  if (!j) return fail("Permintaan nggak ketemu.");
  if (j.status !== "queued" && j.status !== "running") return fail("Permintaan ini udah selesai atau lagi disimpan.");
  if (!j.cancel_url) return fail("Belum tercatat di penyedia. Coba lagi sebentar.");
  try {
    if (!(await provider.cancel(j.cancel_url))) return fail("Udah diproses, nggak bisa dibatalin. Hasilnya tetap muncul.");
  } catch (e) {
    if (e instanceof MediaError || e instanceof MediaRetry) return fail(e.message);
    throw e;
  }
  finish(conn, id, "cancelled", null);
  return { ok: true };
}

// Generate gambar dan video per proyek. Penyedia (lib/mediaProvider.ts) menjalankan permintaannya; app
// mencatat job, menanyakan status saat halaman Generate terbuka, lalu menyimpan hasil sebagai berkas
// proyek di object storage.
//
// Biaya: sebelum dikirim, harga permintaan dihitung dari harga daftar penyedia dan dicatat sebagai
// est_usd. Job yang sedang berjalan atau selesai dihitung ke pagu media bulan itu; yang gagal atau
// dibatalkan sebelum diproses tidak. Angkanya perkiraan harga daftar: tagihan resmi ada di penyedia.
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import { getKurs, rp } from "./money.ts";
import { randomBytes } from "node:crypto";
import { open as openFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { avatarUrl } from "./avatars.ts";
import { MAX_FILE_BYTES } from "./config.ts";
import { getSetting, setSetting, type DB } from "./db.ts";
import { applyMarked, prepareMarked } from "./markImage.ts";
import { parseMark, type Mark } from "./markShape.ts";
import { MediaError, MediaRetry, TOO_LARGE, type ImageInput, type MediaProvider } from "./mediaProvider.ts";
import type { ObjectStore } from "./storage.ts";
import { todayWIB } from "./util.ts";
import { TRIPO_IMAGE_TO_3D, TRIPO_MAX_PROMPT, TRIPO_TEXT_TO_3D, TRIPO_VARIANTS, tripoBody, tripoFaces, tripoVariant } from "./tripo.ts";
import { m, plural } from "./i18n.ts";

export const MAX_PROMPT = 2000;
/** Job aktif (antre, diproses, disimpan) per orang dan seluruh aplikasi. */
export const MAX_ACTIVE_PER_USER = 3;
export const MAX_ACTIVE_TOTAL = 8;
/** Satu permintaan di atas harga ini ditolak, berapa pun sisa pagunya. Cukup untuk video Seedance 30 detik (US$ 7,92). */
export const MAX_JOB_USD = 8;
/** Hasil diunduh ke memori server sebelum disimpan, jadi dibatasi (server 1 GB). */
export const MAX_RESULT_BYTES = 100 * 1024 * 1024;
const MAX_ATTEMPTS = 5;
// Job yang tidak selesai dalam sehari dianggap hilang; hasil di penyedia pun bisa sudah kedaluwarsa.
const STALE_HOURS = 24;

export type MediaKind = "image" | "video" | "model";
export type MediaModel = {
  key: string;
  /** Nama modelnya saja, di atas hasil di Pembuatan media. */
  name: string;
  /** Pilihan di formulir: tugas dan nama model. */
  label: string;
  kind: MediaKind;
  /** Jalur model di penyedia. */
  endpoint: string;
  /** Butuh gambar acuan dari berkas proyek. */
  source: boolean;
  /** Rasio yang ditawarkan; null = mengikuti gambar acuan. */
  ratios: readonly string[] | null;
  /** Rasio yang boleh diminta saat mengubah gambar; tanpa permintaan, hasil mengikuti gambar acuan. */
  reframe?: readonly string[];
  /** Durasi video (detik) yang ditawarkan. */
  durations: readonly number[] | null;
  /** Bisa membuat suara (video). */
  audio: boolean;
  note: string;
  /** Batas panjang deskripsi bila penyedia lebih ketat dari MAX_PROMPT. */
  maxPrompt?: number;
  /** Pilihan versi model di penyedia (Tripo); yang pertama = bawaan. */
  variants?: readonly { value: string; label: string }[];
  /** Tidak ditawarkan lagi; tetap di daftar supaya riwayat lama masih berlabel. */
  retired?: true;
};

/** Seedance 2.5 menerima 4 sampai 30 detik (permintaan Hans 2026-12-21: durasi gambar ke video ditambah). */
const I2V_DURATIONS = [4, 5, 6, 8, 10, 12, 15, 20, 25, 30] as const;

const TRIPO_OPTIONS = TRIPO_VARIANTS.map((v) => ({ value: v.key, label: v.label }));

const RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "4:5"] as const;
/** Rasio yang diterima Seedream 5.0 Pro dan Seedance 2.5 (keduanya tanpa 4:5). */
const HF_RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4"] as const;

/**
 * Model yang ditawarkan, dua jalur (keputusan Hans 2026-12-21): Nano Banana 3 lewat Google Gemini API,
 * Seedream 5.0 Pro dan Seedance 2.5 lewat Higgsfield API (lib/mediaProvider.ts memilih jalurnya). Model
 * hanya muncul bila kunci penyedianya terpasang (`availableModels`). Model fal.ai yang dipensiunkan tetap
 * di daftar supaya riwayat lama masih berlabel. Menambah model = menambah baris di sini dan cabang di `inputFor`.
 */
export const MEDIA_MODELS: readonly MediaModel[] = [
  { key: "nb3", name: "Nano Banana 3", label: m("Gambar dari teks (Nano Banana 3)", "Image from text (Nano Banana 3)"), kind: "image", endpoint: "gemini-nano-banana-3", source: false, ratios: RATIOS, durations: null, audio: false, note: m("Satu gambar 1K dari deskripsi, melalui Google Gemini.", "One 1K image from a description, via Google Gemini.") },
  { key: "nb3-edit", name: "Nano Banana 3", label: m("Ubah gambar (Nano Banana 3)", "Edit image (Nano Banana 3)"), kind: "image", endpoint: "gemini-nano-banana-3", source: true, ratios: null, reframe: RATIOS, durations: null, audio: false, note: m("Mengubah satu gambar dari Berkas proyek sesuai instruksi; rasio mengikuti gambar asal.", "Edits one image from the project Files as instructed; keeps the original ratio.") },
  { key: "sdr5", name: "Seedream 5.0 Pro", label: m("Gambar dari teks (Seedream 5.0 Pro)", "Image from text (Seedream 5.0 Pro)"), kind: "image", endpoint: "bytedance/seedream/v5.0/pro/text-to-image", source: false, ratios: HF_RATIOS, durations: null, audio: false, note: m("Satu gambar 1.5K melalui Higgsfield.", "One 1.5K image via Higgsfield.") },
  { key: "sdr5-edit", name: "Seedream 5.0 Pro", label: m("Ubah gambar (Seedream 5.0 Pro)", "Edit image (Seedream 5.0 Pro)"), kind: "image", endpoint: "bytedance/seedream/v5.0/pro/edit", source: true, ratios: null, reframe: HF_RATIOS, durations: null, audio: false, note: m("Mengubah satu gambar dari Berkas proyek melalui Higgsfield; rasio mengikuti gambar asal.", "Edits one image from the project Files via Higgsfield; keeps the original ratio.") },
  { key: "hsd25-t2v", name: "Seedance 2.5", label: m("Video dari teks (Seedance 2.5)", "Video from text (Seedance 2.5)"), kind: "video", endpoint: "bytedance/seedance-2.5/text-to-video", source: false, ratios: HF_RATIOS, durations: [5, 10], audio: true, note: m("Video 720p melalui Higgsfield.", "720p video via Higgsfield.") },
  { key: "hsd25-i2v", name: "Seedance 2.5", label: m("Video dari gambar (Seedance 2.5)", "Video from image (Seedance 2.5)"), kind: "video", endpoint: "bytedance/seedance-2.5/image-to-video", source: true, ratios: null, durations: I2V_DURATIONS, audio: true, note: m("Menganimasikan satu gambar dari Berkas proyek, 720p melalui Higgsfield.", "Animates one image from the project Files, 720p via Higgsfield.") },
  // Model 3D (GLB) dari satu gambar lewat Tripo; ditawarkan di halaman Model 3D, bukan di Generate.
  { key: "tripo-i23d", name: "Tripo", label: m("Model 3D dari gambar (Tripo)", "3D model from image (Tripo)"), kind: "model", endpoint: TRIPO_IMAGE_TO_3D, source: true, ratios: null, durations: null, audio: false, variants: TRIPO_OPTIONS, note: m("Satu model GLB bertekstur dari satu gambar, melalui Tripo.", "One textured GLB model from an image, via Tripo.") },
  { key: "tripo-t23d", name: "Tripo", label: m("Model 3D dari teks (Tripo)", "3D model from text (Tripo)"), kind: "model", endpoint: TRIPO_TEXT_TO_3D, source: false, ratios: null, durations: null, audio: false, maxPrompt: TRIPO_MAX_PROMPT, variants: TRIPO_OPTIONS, note: m("Satu model GLB bertekstur dari deskripsi, melalui Tripo.", "One textured GLB model from a description, via Tripo.") },
  // Dipensiunkan: fal.ai tidak dipakai lagi (akun dikunci, 20 Des 2026).
  { key: "nb2", name: "Nano Banana 2", label: m("Gambar dari teks (Nano Banana 2)", "Image from text (Nano Banana 2)"), kind: "image", endpoint: "fal-ai/nano-banana-2", source: false, ratios: RATIOS, durations: null, audio: false, note: "", retired: true },
  { key: "nb2-edit", name: "Nano Banana 2", label: m("Ubah gambar (Nano Banana 2)", "Edit image (Nano Banana 2)"), kind: "image", endpoint: "fal-ai/nano-banana-2/edit", source: true, ratios: null, durations: null, audio: false, note: "", retired: true },
  { key: "kling26-t2v", name: "Kling 2.6 Pro", label: m("Video dari teks (Kling 2.6 Pro)", "Video from text (Kling 2.6 Pro)"), kind: "video", endpoint: "fal-ai/kling-video/v2.6/pro/text-to-video", source: false, ratios: ["16:9", "9:16", "1:1"], durations: [5, 10], audio: true, note: "", retired: true },
  { key: "kling26-i2v", name: "Kling 2.6 Pro", label: m("Video dari gambar (Kling 2.6 Pro)", "Video from image (Kling 2.6 Pro)"), kind: "video", endpoint: "fal-ai/kling-video/v2.6/pro/image-to-video", source: true, ratios: null, durations: [5, 10], audio: true, note: "", retired: true },
  { key: "sd25-t2v", name: "Seedance 2.5", label: m("Video dari teks (Seedance 2.5)", "Video from text (Seedance 2.5)"), kind: "video", endpoint: "bytedance/seedance-2.5/us/text-to-video", source: false, ratios: ["16:9", "9:16", "1:1"], durations: [5, 10], audio: true, note: "", retired: true },
  { key: "sd25-i2v", name: "Seedance 2.5", label: m("Video dari gambar (Seedance 2.5)", "Video from image (Seedance 2.5)"), kind: "video", endpoint: "bytedance/seedance-2.5/us/image-to-video", source: true, ratios: null, durations: [5, 10], audio: true, note: "", retired: true },
];

export const mediaModel = (key: unknown): MediaModel | undefined => MEDIA_MODELS.find((row) => row.key === key);
/** Model yang bisa dipilih untuk permintaan baru. */
export const OFFERED_MODELS: readonly MediaModel[] = MEDIA_MODELS.filter((row) => !row.retired);
/** Model yang bisa dipilih dengan kunci penyedia yang terpasang. */
export const availableModels = (provider: Pick<MediaProvider, "has"> | null): MediaModel[] => (provider ? OFFERED_MODELS.filter((row) => provider.has(row.endpoint)) : []);
/** Gambar bisa dibuat (kunci Gemini atau Higgsfield terpasang). Kunci Tripo saja tidak cukup untuk Generate/Moodboard. */
export const imageOn = (provider: Pick<MediaProvider, "has"> | null): boolean => availableModels(provider).some((row) => row.kind === "image");
/** Model 3D bisa dibuat (kunci Tripo terpasang). */
export const modelOn = (provider: Pick<MediaProvider, "has"> | null): boolean => availableModels(provider).some((row) => row.kind === "model");
/** Video bisa dibuat (kunci Higgsfield terpasang). */
export const videoOn = (provider: Pick<MediaProvider, "has"> | null): boolean => availableModels(provider).some((row) => row.kind === "video");

/**
 * Model bawaan untuk fitur yang memilih sendiri (Moodboard, Asisten): gambar pakai
 * Nano Banana 3 bila Gemini terpasang, kalau tidak Seedream 5.0 Pro; video pakai Seedance 2.5.
 * undefined = tidak ada model yang aktif untuk jenis itu.
 */
export function defaultModel(provider: Pick<MediaProvider, "has"> | null, kind: MediaKind, withSource: boolean): string | undefined {
  const order = kind === "video" ? (withSource ? ["hsd25-i2v"] : ["hsd25-t2v"]) : withSource ? ["nb3-edit", "sdr5-edit"] : ["nb3", "sdr5"];
  const ok = new Set(availableModels(provider).map((row) => row.key));
  return order.find((k) => ok.has(k));
}

/** Model yang mengolah gambar acuan, pasangan dari model teks yang sama (mis. nb3 -> nb3-edit). null = sudah memakai acuan, atau tidak punya pasangan. */
export const sourcePair = (row: MediaModel): string | null =>
  row.source ? null : OFFERED_MODELS.find((x) => x.source && x.kind === row.kind && x.name === row.name)?.key ?? null;

export type MediaParams = { ratio?: string; duration?: number; audio?: boolean; variant?: string; /** Hanya area bertanda yang diubah. */ marked?: true; /** Papan material Moodboard (lib/materialBoard.ts), termasuk hasil ubahannya. */ sheet?: true; /** Label di papan baru. */ labels?: string[]; /** Model 3D ini untuk diletakkan di satu model lain (Tambah benda). */ place?: PlaceFor };
export type PlaceFor = { file: number; name: string; height: number };

/** Model pengolah gambar untuk mengubah satu gambar: model yang membuat gambar itu, atau bawaan bila tidak tersedia. */
export function editModelFor(conn: DB, provider: Pick<MediaProvider, "has"> | null, projectId: number, fileId: number): string | undefined {
  const made = mediaModel(conn.prepare("SELECT model FROM media_jobs WHERE file_id=? AND project_id=? AND kind='image'").pluck().get(fileId, projectId));
  const key = made && !made.retired ? (made.source ? made.key : sourcePair(made)) : null;
  return key && availableModels(provider).some((row) => row.key === key) ? key : defaultModel(provider, "image", true);
}

/** Pembungkus permintaan untuk area bertanda; teks pengguna disalin apa adanya. */
export const markedPrompt = (request: string): string => `The first image is the original. The second image is the same picture with one area covered in translucent magenta paint; the paint only shows WHERE to edit.
Edit the first image. Apply the request below only inside the painted area:
"""
${request}
"""
Anything you add must look like it was made together with the original: same medium and technique (painting, photo, illustration, print), same brushwork or grain, same level of detail, sharpness, palette, light direction and perspective. It must not look like a pasted sticker or a photo cut-out.
Size it so the whole object, including its shadow, fits inside the painted area with a small margin; do not let it be cropped.
Keep everything outside that area exactly as it is: same framing, position, scale, colors, lighting and text. Keep the background inside the area unchanged around the edit. Never draw the magenta paint. Return the full picture.`;

/** Gambar yang lebih besar dari ini tidak dimuat ke memori server untuk ditandai. */
const MAX_MARK_BYTES = 40 * 1024 * 1024;

/** Rasio yang dikirim: yang diminta bila model menerimanya, kalau tidak vertikal 9:16 (format Reels/TikTok); null bila model mengikuti gambar acuan. */
export function fitRatio(key: string | undefined, asked: string | null | undefined): string | null {
  const ratios = mediaModel(key)?.ratios ?? null;
  if (!ratios) return null;
  return asked && ratios.includes(asked) ? asked : "9:16";
}

/**
 * Masukan untuk penyedia. `sourceUrl` = URL unduh sementara gambar acuan di storage proyek. Untuk
 * Higgsfield, ini persis badan JSON yang dikirim (nama parameter dari halaman API model).
 */
export function inputFor(row: MediaModel, prompt: string, p: MediaParams, sourceUrl: string | null, markedUrl: string | null = null, photoUrls: string[] = []): ImageInput | Record<string, unknown> {
  switch (row.key) {
    case "nb3":
      return { prompt, aspectRatio: p.ratio, imageSize: "1K" };
    case "nb3-edit":
      return { prompt, ...(p.ratio ? { aspectRatio: p.ratio } : {}), imageSize: "1K", sourceUrl, ...(markedUrl ? { markedUrl } : {}), ...(photoUrls.length ? { photoUrls } : {}) };
    case "sdr5":
      return { prompt, resolution: "1.5k", aspect_ratio: p.ratio };
    case "sdr5-edit":
      return { prompt, image_urls: photoUrls.length ? photoUrls : markedUrl ? [sourceUrl, markedUrl] : [sourceUrl], resolution: "1.5k", aspect_ratio: p.ratio ?? "auto" };
    case "hsd25-t2v":
      return { prompt, duration: p.duration, resolution: "720p", aspect_ratio: p.ratio, output_format: "mp4", generate_audio: Boolean(p.audio) };
    case "hsd25-i2v":
      return { prompt, image_url: sourceUrl, duration: p.duration, resolution: "720p", output_format: "mp4", generate_audio: Boolean(p.audio) };
    case "tripo-i23d":
    case "tripo-t23d": {
      // Gambar ke 3D tidak memakai prompt; tekstur PBR supaya material tampil wajar di penampil.
      const v = tripoVariant(p.variant ?? TRIPO_VARIANTS[0].key);
      if (!v) throw new MediaError(m("Pilih model 3D yang tersedia.", "Select an available 3D model."));
      const body = { ...tripoBody(v), ...(p.place ? tripoFaces(v) : {}) };
      return row.key === "tripo-i23d" ? { input: sourceUrl, ...body } : { prompt, ...body };
    }
    default:
      throw new MediaError(m("Model tidak dikenali.", "Unknown model."));
  }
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
  const n = typeof raw === "string" && /^\d{1,5}([.,]\d{1,6})?$/.test(raw.trim()) ? Number(raw.trim().replace(",", ".")) : NaN;
  if (!Number.isFinite(n) || n < 1 || n > MAX_BUDGET_USD) return { ok: false, error: m(`Batas anggaran harus berupa angka 1 sampai ${MAX_BUDGET_USD.toLocaleString("id-ID")} (USD).`, `The budget limit must be between 1 and ${MAX_BUDGET_USD.toLocaleString("en-US")} (USD).`) };
  setSetting(conn, BUDGET_KEY, String(n), userId);
  return { ok: true };
}

export type MediaUsage = { month: string; spentUsd: number; budgetUsd: number; over: boolean; images: number; videos: number; models: number; failed: number };

/** Pemakaian satu bulan kalender WIB ("YYYY-MM"; bawaan bulan berjalan) terhadap pagu media. */
export function mediaUsage(conn: DB, month = todayWIB().slice(0, 7)): MediaUsage {
  const r = conn
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN status IN ${COUNTED} THEN est_usd END), 0) AS spent,
              COALESCE(SUM(status IN ${COUNTED} AND kind='image'), 0) AS images,
              COALESCE(SUM(status IN ${COUNTED} AND kind='video'), 0) AS videos,
              COALESCE(SUM(status IN ${COUNTED} AND kind='model'), 0) AS models,
              COALESCE(SUM(status='failed'), 0) AS failed
       FROM media_jobs WHERE strftime('%Y-%m', created_at, '+7 hours') = ?`,
    )
    .get(month) as { spent: number; images: number; videos: number; models: number; failed: number };
  // Biaya dari proyek yang sudah dihapus tetap dihitung (lib/projectDelete.ts).
  for (const c of conn.prepare("SELECT kind, jobs, est_usd FROM media_spend_carry WHERE month=?").all(month) as { kind: string; jobs: number; est_usd: number }[]) {
    r.spent += c.est_usd;
    if (c.kind === "image") r.images += c.jobs;
    else if (c.kind === "model") r.models += c.jobs;
    else r.videos += c.jobs;
  }
  const budgetUsd = getMediaBudget(conn);
  return { month, spentUsd: r.spent, budgetUsd, over: r.spent >= budgetUsd, images: r.images, videos: r.videos, models: r.models, failed: r.failed };
}

// ---- Job

export type MediaJob = {
  id: number; kind: MediaKind; model: string; prompt: string; /** Teks yang ditulis pengguna, bila promptnya disusun AI. */ request: string | null; params: MediaParams; status: "queued" | "running" | "saving" | "done" | "failed" | "cancelled";
  est_usd: number; file_id: number | null; file_name: string | null; file_mime: string | null; source_name: string | null; /** Brand yang menjadi acuan. */ brand: string | null; error: string | null; user_id: number | null; user: string | null; photo: string | null; created_on: string; created_time: string; finished_time: string | null;
};

const parseParams = (raw: string): MediaParams => {
  try {
    const v = JSON.parse(raw) as MediaParams;
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
};

/** Job gambar dan video satu proyek (halaman Generate), terbaru dulu. Berkas hasil hanya disertakan bila sudah siap dan belum dihapus. */
export function listJobs(conn: DB, projectId: number, limit = 40, kinds: readonly MediaKind[] = ["image", "video"]): MediaJob[] {
  const rows = conn
    .prepare(
      `SELECT j.id, j.kind, j.model, j.prompt, j.request, j.params, j.status, j.est_usd, f.id AS file_id, f.name AS file_name, f.mime AS file_mime, s.name AS source_name, b.name AS brand, j.error, j.user_id, u.name AS user, u.avatar,
              date(j.created_at, '+7 hours') AS created_on, strftime('%H:%M', j.created_at, '+7 hours') AS created_time, strftime('%H:%M', j.finished_at, '+7 hours') AS finished_time
       FROM media_jobs j LEFT JOIN users u ON u.id=j.user_id
       LEFT JOIN files f ON f.id=j.file_id AND f.status='ready'
       LEFT JOIN files s ON s.id=j.source_file_id LEFT JOIN brands b ON b.id=j.brand_id
       WHERE j.project_id=? AND j.kind IN (SELECT value FROM json_each(?)) ORDER BY j.id DESC LIMIT ?`,
    )
    .all(projectId, JSON.stringify(kinds), limit) as (Omit<MediaJob, "params" | "photo"> & { params: string; avatar: string | null })[];
  return rows.map(({ avatar, ...r }) => ({ ...r, photo: avatarUrl(r.user_id, avatar), params: parseParams(r.params) }));
}

export const activeJobs = (conn: DB, projectId: number): number =>
  conn.prepare(`SELECT COUNT(*) FROM media_jobs WHERE project_id=? AND status IN ${ACTIVE}`).pluck().get(projectId) as number;

/** Gambar proyek yang bisa dijadikan acuan (JPG, PNG, WebP), terbaru dulu. */
export function sourceImages(conn: DB, projectId: number, limit = 200): { id: number; name: string }[] {
  return conn
    .prepare("SELECT id, name FROM files WHERE project_id=? AND status='ready' AND mime IN ('image/jpeg','image/png','image/webp') ORDER BY id DESC LIMIT ?")
    .all(projectId, limit) as { id: number; name: string }[];
}

/** Gambar ini papan material dari Moodboard. */
const isSheet = (conn: DB, fileId: number): boolean =>
  conn.prepare("SELECT 1 FROM media_jobs WHERE file_id=? AND json_extract(params, '$.sheet')=1").get(fileId) !== undefined;

type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });
const usd = (n: number, conn: DB): string => rp(n, getKurs(conn));

/**
 * Buat job dan kirim ke penyedia. Urutannya: periksa masukan, tanya harga, cadangkan pagu (satu
 * transaksi dengan pemeriksaan batas), baru kirim. Bila pengiriman gagal, job ditandai gagal dan
 * cadangannya lepas. Pemanggil sudah memastikan user boleh mengakses proyeknya.
 */
export async function createJob(
  conn: DB,
  store: ObjectStore,
  provider: MediaProvider,
  p: { projectId: number; userId: number; model: unknown; prompt: string | null; ratio?: string | null; duration?: number | null; audio?: boolean; variant?: string | null; sourceFileId?: number | null; board?: boolean; request?: string | null; /** Brand yang menjadi acuan prompt ini. */ brandId?: number | null; /** Area yang diubah di gambar acuan. */ mark?: Mark | null; /** Promptnya membuat papan material dengan label ini. */ sheet?: string[]; /** Foto acuan (JPG kecil), urut seperti disebut di prompt; menggantikan isi gambar acuan. */ photos?: Uint8Array[]; /** Model 3D: diletakkan di model ini begitu jadi. */ place?: PlaceFor },
): Promise<{ ok: true; id: number; estUsd: number } | Fail> {
  const row = mediaModel(p.model);
  if (!row || row.retired) return fail(m("Pilih jenis yang tersedia.", "Select an available type."));
  const prompt = (p.prompt ?? "").replace(/\r\n?/g, "\n").trim();
  if (prompt.length < 3) return fail(m("Deskripsi wajib diisi.", "Description is required."));
  const maxPrompt = row.maxPrompt ?? MAX_PROMPT;
  if (prompt.length > maxPrompt) return fail(m(`Deskripsi terlalu panjang (maksimal ${maxPrompt} karakter).`, `The description is too long (maximum ${maxPrompt} characters).`));
  const params: MediaParams = {};
  if (row.ratios) {
    if (!p.ratio || !row.ratios.includes(p.ratio)) return fail(m("Pilih rasio yang tersedia.", "Select an available aspect ratio."));
    params.ratio = p.ratio;
  } else if (p.ratio && row.reframe?.includes(p.ratio)) params.ratio = p.ratio;
  if (row.durations) {
    if (!p.duration || !row.durations.includes(p.duration)) return fail(m("Pilih durasi yang tersedia.", "Select an available duration."));
    params.duration = p.duration;
  }
  if (row.audio && p.audio) params.audio = true;
  if (row.variants) {
    const v = p.variant || row.variants[0].value;
    if (!row.variants.some((x) => x.value === v)) return fail(m("Pilih model yang tersedia.", "Select an available model."));
    params.variant = v;
  }

  if (row.kind === "model" && p.place) params.place = p.place;

  let sourceId: number | null = null;
  let sourceUrl: string | null = null;
  let markSource: { key: string; size: number } | null = null;
  if (p.mark && (row.kind !== "image" || !row.source || !row.reframe)) return fail(m("Jenis ini tidak dapat mengubah bagian yang ditandai.", "This type cannot edit a marked area."));
  if (row.source) {
    const src = p.sourceFileId
      ? (conn.prepare("SELECT id, object_key, size_bytes FROM files WHERE id=? AND project_id=? AND status='ready' AND mime IN ('image/jpeg','image/png','image/webp')").get(p.sourceFileId, p.projectId) as { id: number; object_key: string; size_bytes: number } | undefined)
      : undefined;
    if (!src && (p.sourceFileId || !p.photos?.length)) return fail(m("Pilih gambar acuan terlebih dahulu (JPG, PNG, atau WebP).", "Select a reference image first (JPG, PNG, or WebP)."));
    sourceId = src?.id ?? null;
    // Adaptor mengambil gambar acuan lewat URL sementara; satu jam cukup.
    if (p.mark && src) markSource = { key: src.object_key, size: src.size_bytes };
    else if (src && !p.photos?.length) sourceUrl = await store.presignGet(src.object_key, 3600);
  }

  // Papan material yang diubah tetap papan material.
  if (p.sheet || (p.board && sourceId !== null && isSheet(conn, sourceId))) params.sheet = true;
  if (p.sheet?.length) params.labels = p.sheet;

  // Pemeriksaan murah dulu, supaya pagu yang sudah habis tidak memicu panggilan ke penyedia.
  const pre = mediaUsage(conn);
  if (pre.over) return fail(m(`Batas anggaran media bulan ini (${usd(pre.budgetUsd, conn)}) telah tercapai.`, `This month's media budget limit (${usd(pre.budgetUsd, conn)}) has been reached.`));

  let sent = params;
  let markedUrl: string | null = null;
  if (p.mark && markSource) {
    if (markSource.size > MAX_MARK_BYTES) return fail(m("Ukuran gambar terlalu besar untuk ditandai (maksimal 40 MB).", "The image is too large to mark (maximum 40 MB)."));
    const original = await store.get(markSource.key);
    if (!original) return fail(m("File gambar tidak ditemukan di penyimpanan.", "The image file was not found in storage."));
    let ready;
    try {
      ready = await prepareMarked(original, p.mark, row.reframe!);
    } catch (e) {
      if (e instanceof MediaError) return fail(e.message);
      throw e;
    }
    sourceUrl = await tempImage(conn, store, p.projectId, p.userId, ready.base);
    markedUrl = await tempImage(conn, store, p.projectId, p.userId, ready.marked);
    sent = { ratio: ready.ratio };
    delete params.ratio;
    params.marked = true;
  }

  const photoUrls: string[] = [];
  for (const x of row.source ? p.photos ?? [] : []) photoUrls.push(await tempImage(conn, store, p.projectId, p.userId, x));
  const input = inputFor(row, p.mark ? markedPrompt(prompt) : prompt, sent, sourceUrl, markedUrl, photoUrls);
  let est: number;
  try {
    est = await provider.estimate(row.endpoint, input);
  } catch (e) {
    if (e instanceof MediaError || e instanceof MediaRetry) return fail(e.message);
    throw e;
  }
  if (est > MAX_JOB_USD) return fail(m(`Estimasi biaya ${usd(est, conn)} melebihi batas ${usd(MAX_JOB_USD, conn)} per permintaan.`, `The estimated cost of ${usd(est, conn)} exceeds the limit of ${usd(MAX_JOB_USD, conn)} per request.`));

  const reserved = conn
    .transaction((): { ok: true; id: number } | Fail => {
      const u = mediaUsage(conn);
      if (u.spentUsd + est > u.budgetUsd) return fail(m(`Biaya permintaan ini (${usd(est, conn)}) melebihi sisa anggaran (${usd(Math.max(0, u.budgetUsd - u.spentUsd), conn)}).`, `This request (${usd(est, conn)}) exceeds the remaining budget (${usd(Math.max(0, u.budgetUsd - u.spentUsd), conn)}).`));
      const mine = conn.prepare(`SELECT COUNT(*) FROM media_jobs WHERE user_id=? AND status IN ${ACTIVE}`).pluck().get(p.userId) as number;
      if (mine >= MAX_ACTIVE_PER_USER) return fail(m(`Anda masih memiliki ${mine} permintaan yang sedang berjalan. Tunggu hingga salah satunya selesai.`, `You still have ${mine} ${plural(mine, "request")} in progress. Wait for one to finish.`));
      const all = conn.prepare(`SELECT COUNT(*) FROM media_jobs WHERE status IN ${ACTIVE}`).pluck().get() as number;
      if (all >= MAX_ACTIVE_TOTAL) return fail(m("Antrean sedang penuh. Coba lagi dalam beberapa menit.", "The queue is full. Try again in a few minutes."));
      const info = conn
        .prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, params, source_file_id, est_usd, board, request, mark, brand_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(p.projectId, p.userId, row.kind, row.key, prompt, JSON.stringify(params), sourceId, est, p.board && row.kind === "image" ? 1 : 0, p.request?.trim().slice(0, MAX_PROMPT) || null, p.mark ? JSON.stringify(p.mark) : null, p.brandId ?? null);
      return { ok: true, id: Number(info.lastInsertRowid) };
    })
    .immediate();
  if (!reserved.ok) return reserved;

  try {
    const s = await provider.submit(row.endpoint, input);
    conn.prepare("UPDATE media_jobs SET request_id=?, status_url=?, response_url=?, cancel_url=?, polled_at=datetime('now') WHERE id=?").run(s.requestId, s.statusUrl, s.responseUrl, s.cancelUrl, reserved.id);
  } catch (e) {
    const msg = e instanceof MediaError || e instanceof MediaRetry ? e.message : m("Permintaan gagal dikirim ke penyedia.", "The request could not be sent to the provider.");
    finish(conn, reserved.id, "failed", msg);
    if (!(e instanceof MediaError || e instanceof MediaRetry)) console.error("[media] kirim gagal:", e);
    return fail(msg);
  }
  return { ok: true, id: reserved.id, estUsd: est };
}

/**
 * Gambar sementara untuk penyedia (URL satu jam). Barisnya sengaja dibiarkan 'pending': tidak tampil di mana pun,
 * dan sweepStaleUploads (lib/files.ts) menghapus objeknya setelah sehari.
 */
async function tempImage(conn: DB, store: ObjectStore, projectId: number, userId: number, bytes: Uint8Array): Promise<string> {
  const key = `projects/${projectId}/${randomBytes(16).toString("hex")}`;
  const name = "acuan sementara.jpg", mime = "image/jpeg";
  conn.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, uploaded_by) VALUES (?,?,?,?,?,?)").run(projectId, name, key, mime, bytes.byteLength, userId);
  await store.put(key, bytes, { mime, filename: name });
  return store.presignGet(key, 3600);
}

const SAVE_FAILED = m("Hasil gagal diambil. Biaya mungkin tetap dikenakan.", "The result could not be retrieved. You may still be charged.");
/** Teks kedua pesan di atas sebelum mode dua bahasa; masih tersimpan di job lama. */
const LEGACY_ERRORS = `'Berkas hasil terlalu besar untuk disimpan.','Hasilnya gagal diambil. Biaya mungkin tetap ditagih.'`;
/**
 * Job model 3D yang sudah jadi di Tripo tetapi gagal disimpan (kebesaran atau unduhan putus). Tripo
 * menyimpan hasil 7 hari dan sudah menagihnya, jadi menyimpan ulang tidak membuat model baru.
 */
const RETRYABLE = `kind='model' AND status='failed' AND status_url LIKE 'tripo:%' AND error IN ('${TOO_LARGE}','${SAVE_FAILED}',${LEGACY_ERRORS}) AND created_at > datetime('now','-6 days')`;

export const canRetrySave = (conn: DB, id: number): boolean => Boolean(conn.prepare(`SELECT 1 FROM media_jobs WHERE id=? AND ${RETRYABLE}`).get(id));

/** Simpan ulang hasil job (lihat RETRYABLE). Biayanya dicatat lagi ke pagu karena Tripo sudah menagih. */
export function retrySave(conn: DB, id: number, projectId: number, userId: number): { ok: true } | Fail {
  return conn
    .transaction((): { ok: true } | Fail => {
      const j = conn.prepare(`SELECT est_usd FROM media_jobs WHERE id=? AND project_id=? AND ${RETRYABLE}`).get(id, projectId) as { est_usd: number } | undefined;
      if (!j) return fail(m("Hasil ini sudah tidak dapat diambil.", "This result can no longer be retrieved."));
      const u = mediaUsage(conn);
      if (u.spentUsd + j.est_usd > u.budgetUsd) return fail(m(`Sisa anggaran media (${usd(Math.max(0, u.budgetUsd - u.spentUsd), conn)}) tidak mencukupi.`, `The remaining media budget (${usd(Math.max(0, u.budgetUsd - u.spentUsd), conn)}) is not sufficient.`));
      const mine = conn.prepare(`SELECT COUNT(*) FROM media_jobs WHERE user_id=? AND status IN ${ACTIVE}`).pluck().get(userId) as number;
      if (mine >= MAX_ACTIVE_PER_USER) return fail(m(`Anda masih memiliki ${mine} permintaan yang sedang berjalan. Tunggu hingga salah satunya selesai.`, `You still have ${mine} ${plural(mine, "request")} in progress. Wait for one to finish.`));
      conn.prepare("UPDATE media_jobs SET status='running', error=NULL, finished_at=NULL, attempts=0, retried_at=datetime('now'), polled_at=datetime('now','-1 minutes') WHERE id=?").run(id);
      return { ok: true };
    })
    .immediate();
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
  if (at(0, 0x67, 0x6c, 0x54, 0x46) && at(4, 2, 0, 0, 0)) return { mime: "model/gltf-binary", ext: "glb" };
  return null;
}

type JobRow = { id: number; project_id: number; user_id: number | null; kind: MediaKind; status: string; request_id: string | null; status_url: string | null; response_url: string | null; file_id: number | null; attempts: number; board: number; model: string; source_file_id: number | null; mark: string | null; place_name: string | null };

/** Hasil model untuk job bertanda: hanya area tandanya yang ditempel ke gambar asal. */
async function mergeMarked(conn: DB, store: ObjectStore, j: JobRow, result: Uint8Array): Promise<Uint8Array> {
  const mark = parseMark(j.mark);
  const ratios = mediaModel(j.model)?.reframe;
  const key = j.source_file_id === null ? undefined : (conn.prepare("SELECT object_key FROM files WHERE id=? AND status='ready'").pluck().get(j.source_file_id) as string | undefined);
  const original = key ? await store.get(key) : null;
  // Tanpa gambar asal, bagian di luar tanda tidak bisa dijamin sama: jangan simpan hasil mentahnya.
  if (!mark || !ratios || !original) throw new MediaError(m("Gambar asal sudah dihapus, sehingga hasilnya tidak dapat ditempel. Biaya mungkin tetap dikenakan.", "The original image was deleted, so the result could not be merged. You may still be charged."));
  return applyMarked(original, result, mark, ratios);
}

/**
 * Majukan satu job: tanya status ke penyedia, dan bila selesai unduh hasilnya lalu simpan sebagai
 * berkas proyek. Aman dipanggil bersamaan dari beberapa tab: hanya satu pemanggil yang memenangkan
 * klaim 'saving'. Baris berkas dibuat 'pending' sebelum objeknya ditulis (aturan lib/files.ts), jadi
 * tidak ada objek tanpa catatan bila proses berhenti di tengah.
 */
export async function syncJob(conn: DB, store: ObjectStore, provider: MediaProvider, id: number): Promise<void> {
  const j = conn.prepare(`SELECT id, project_id, user_id, kind, status, request_id, status_url, response_url, file_id, attempts, board, model, source_file_id, mark, json_extract(params, '$.place.name') AS place_name FROM media_jobs WHERE id=? AND status IN ${ACTIVE}`).get(id) as JobRow | undefined;
  if (!j) return;
  if (conn.prepare(`SELECT 1 FROM media_jobs WHERE id=? AND COALESCE(retried_at, created_at) < datetime('now','-${STALE_HOURS} hours')`).get(id)) {
    return finish(conn, id, "failed", m("Permintaan tidak selesai dalam satu hari. Biaya mungkin tetap dikenakan; periksa dasbor penyedia.", "The request did not finish within a day. You may still be charged; check the provider dashboard."));
  }
  if (!j.request_id || !j.status_url || !j.response_url) {
    // Dicadangkan tetapi tidak pernah tercatat terkirim (proses berhenti di tengah pengiriman).
    if (conn.prepare("SELECT 1 FROM media_jobs WHERE id=? AND created_at < datetime('now','-2 minutes')").get(id)) finish(conn, id, "failed", m("Pengiriman ke penyedia tidak selesai.", "The submission to the provider did not complete."));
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
  let tmp: string | null = null;
  try {
    const claim = conn
      .prepare("UPDATE media_jobs SET status='saving', polled_at=datetime('now') WHERE id=? AND (status IN ('queued','running') OR (status='saving' AND polled_at <= datetime('now','-5 minutes')))")
      .run(id);
    if (claim.changes !== 1) return;

    const url = await provider.result(j.response_url, j.kind);
    // Model 3D bisa ratusan MB: dialirkan lewat berkas sementara di disk, tidak ditampung di memori.
    let got: { bytes: Uint8Array; size: number } | { file: string; size: number; head: Uint8Array };
    if (j.kind === "model" && provider.downloadFile) {
      tmp = join(tmpdir(), `narta-media-${id}-${randomBytes(6).toString("hex")}`);
      const { size } = await provider.downloadFile(url, MAX_FILE_BYTES, tmp);
      const fh = await openFile(tmp, "r");
      const head = new Uint8Array(64);
      try {
        await fh.read(head, 0, head.length, 0);
      } finally {
        await fh.close();
      }
      got = { file: tmp, size, head: head.subarray(0, Math.min(size, head.length)) };
    } else {
      const { bytes: raw } = await provider.download(url, MAX_RESULT_BYTES);
      const bytes = j.mark ? await mergeMarked(conn, store, j, raw) : raw;
      got = { bytes, size: bytes.byteLength };
    }
    const type = sniffMedia("file" in got ? got.head : got.bytes);
    if (!type || !type.mime.startsWith(`${j.kind}/`)) throw new MediaError(m("Format file hasil dari penyedia tidak didukung.", "The provider returned an unsupported file format."));
    const name = j.place_name ? `${j.place_name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Benda"} (AI ${id}).${type.ext}` : `AI ${j.kind === "image" ? "gambar" : j.kind === "video" ? "video" : "model 3D"} ${id}.${type.ext}`;

    // Percobaan ulang memakai baris dan kunci yang sama (put menimpa), jadi tidak ada objek ganda.
    let fileId = j.file_id && conn.prepare("SELECT 1 FROM files WHERE id=? AND status='pending'").get(j.file_id) ? j.file_id : null;
    let key: string;
    if (fileId) {
      key = conn.prepare("SELECT object_key FROM files WHERE id=?").pluck().get(fileId) as string;
      conn.prepare("UPDATE files SET name=?, mime=?, size_bytes=? WHERE id=?").run(name, type.mime, got.size, fileId);
    } else {
      key = `projects/${j.project_id}/${randomBytes(16).toString("hex")}`;
      fileId = conn.transaction(() => {
        const info = conn.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, uploaded_by, board) VALUES (?,?,?,?,?,?,?)").run(j.project_id, name, key, type.mime, got.size, j.user_id, j.board && type.mime.startsWith("image/") ? 1 : 0);
        conn.prepare("UPDATE media_jobs SET file_id=? WHERE id=?").run(Number(info.lastInsertRowid), id);
        return Number(info.lastInsertRowid);
      })();
    }
    if ("file" in got) await store.putFile(key, got.file, got.size, { mime: type.mime, filename: name });
    else await store.put(key, got.bytes, { mime: type.mime, filename: name });
    conn.transaction(() => {
      conn.prepare("UPDATE files SET status='ready' WHERE id=?").run(fileId);
      conn.prepare("UPDATE media_jobs SET status='done', error=NULL, finished_at=datetime('now') WHERE id=? AND status='saving'").run(id);
    })();
  } catch (e) {
    if (e instanceof MediaError) return finish(conn, id, "failed", e.message);
    // Sementara (jaringan, penyedia, storage): kembali ke 'running' supaya dicoba lagi, sampai batas percobaan.
    if (!(e instanceof MediaRetry)) console.error(`[media] job ${id}:`, e);
    if (j.attempts + 1 >= MAX_ATTEMPTS) return finish(conn, id, "failed", SAVE_FAILED);
    conn.prepare(`UPDATE media_jobs SET attempts=attempts+1, status=CASE WHEN status='saving' THEN 'running' ELSE status END, polled_at=datetime('now') WHERE id=? AND status IN ${ACTIVE}`).run(id);
  } finally {
    if (tmp) await rm(tmp, { force: true }).catch(() => {});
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
  if (!j) return fail(m("Permintaan tidak ditemukan.", "Request not found."));
  if (j.status !== "queued" && j.status !== "running") return fail(m("Permintaan ini sudah selesai atau sedang disimpan.", "This request is already finished or being saved."));
  if (!j.cancel_url) return fail(m("Permintaan belum tercatat di penyedia. Coba lagi beberapa saat lagi.", "The provider has not registered this request yet. Try again shortly."));
  try {
    if (!(await provider.cancel(j.cancel_url))) return fail(m("Permintaan sudah diproses dan tidak dapat dibatalkan. Hasilnya tetap akan ditampilkan.", "The request is already being processed and cannot be cancelled. The result will still appear."));
  } catch (e) {
    if (e instanceof MediaError || e instanceof MediaRetry) return fail(e.message);
    throw e;
  }
  finish(conn, id, "cancelled", null);
  return { ok: true };
}

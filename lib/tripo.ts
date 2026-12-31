// Adaptor Tripo API (model 3D dari satu gambar, hasil GLB) untuk lib/mediaProvider.ts. Dipilih Hans
// 2026-12-21: Higgsfield API tidak punya model 3D; Tripo dibayar per pakai dari saldo prabayar.
// Tripo punya antrean sendiri, jadi app cukup mencatat task_id dan menanyakan statusnya.
//
// Kontrak yang dipakai (developers.tripo3d.ai, dibaca 2026-12-21):
//   POST {api}/generation/image-to-model   header Authorization: Bearer KEY, badan JSON:
//        { input: URL gambar publik, model: "v3.1-20260211", texture, pbr, texture_quality }
//     -> { code: 0, data: { task_id } }
//   POST {api}/generation/text-to-model    { prompt (maks 1024 karakter), model, texture, pbr, texture_quality }
//   GET  {api}/tasks/{task_id}
//     -> { code: 0, data: { status, progress, output?: { model_url, rendered_image_url }, error_code?, error_message?,
//                          credits_consumed, cost_amount (USD), files_expired, files_expire_at } }
//        status: queued | running | success | failed | cancelled (banned/expired = lama, dianggap gagal;
//        unknown = tunggu). Gagal dan batal tidak ditagih. Berkas hasil disimpan 7 hari.
//   GET  {api}/account/balance             -> saldo (dipakai skrip cek kunci, tidak ditagih)
//   Galat: { code, message }. 401 kunci salah, 403 + 2010 saldo kurang, 400 masukan ditolak (2008 = konten
//   melanggar), 429 batas laju/konkurensi, 5xx gangguan. Tidak ada endpoint pembatalan.
// Harga per model: lihat TRIPO_VARIANTS.
import { MediaError, MediaRetry, type MediaProvider } from "./mediaProvider.ts";
import { downloadLimited, downloadToFile } from "./mediaFetch.ts";
import { m } from "./i18n.ts";

export type TripoConfig = { auth: string; api: string };

const API = "https://openapi.tripo3d.ai/v3";
/** Awalan URL status/hasil yang disimpan di media_jobs untuk job Tripo. */
export const TRIPO_PREFIX = "tripo:";
export const TRIPO_IMAGE_TO_3D = "tripo/v3.1/image-to-model";
export const TRIPO_TEXT_TO_3D = "tripo/v3.1/text-to-model";
/** Batas panjang prompt teks ke 3D di Tripo. */
export const TRIPO_MAX_PROMPT = 1024;
const TIMEOUT_MS = 30_000;

/**
 * Pilihan model 3D yang ditawarkan (permintaan Hans 2026-12-21: "tambahkan semua opsi model"). Semuanya
 * dengan tekstur standar + PBR. Harga dalam USD (1 kredit = US$ 0,01) dari estimasi `tripo make --dry-run`
 * Tripo CLI 0.11.6 (21 Des 2026) dan developers.tripo3d.ai/en/models/p1 (P2: tekstur standar US$ 1,10).
 * "Ultra" = geometry_quality "detailed" (hanya seri H). H3.5 masih Preview. P1: halaman harga resmi, 31 Des 2026.
 * Legacy H3.0 tidak ditawarkan.
 */
export const TRIPO_VARIANTS = [
  { key: "h31", label: "H3.1", model: "v3.1-20260211", detailed: false, usd: { text: 0.2, image: 0.3 } },
  { key: "h31u", label: "H3.1 Ultra", model: "v3.1-20260211", detailed: true, usd: { text: 0.4, image: 0.5 } },
  { key: "h35", label: "H3.5 (Preview)", model: "v3.5-20261108", detailed: false, usd: { text: 0.4, image: 0.4 } },
  { key: "h35u", label: "H3.5 Ultra (Preview)", model: "v3.5-20261108", detailed: true, usd: { text: 0.55, image: 0.55 } },
  { key: "p2", label: "P2", model: "P2-20260801", detailed: false, usd: { text: 1.1, image: 1.1 } },
  { key: "p1", label: "P1 (low-poly)", model: "P1-20260311", detailed: false, usd: { text: 0.4, image: 0.5 } },
] as const;
export type TripoVariant = (typeof TRIPO_VARIANTS)[number];
export const tripoVariant = (key: unknown): TripoVariant | undefined => TRIPO_VARIANTS.find((v) => v.key === key);

/** Badan permintaan untuk satu pilihan model. `geometry_quality` hanya dikirim untuk Ultra (seri P menolaknya). */
export function tripoBody(v: TripoVariant): Record<string, unknown> {
  return { model: v.model, texture: true, pbr: true, texture_quality: "standard", ...(v.detailed ? { geometry_quality: "detailed" } : {}) };
}

/**
 * Batas segitiga untuk benda yang diletakkan di tur. Tanpa batas, seri H membuat sampai 2 juta segitiga (5 juta untuk
 * Ultra): satu kursi bisa lebih berat dari seluruh bangunan. Tidak menambah biaya. Seri P sudah maksimal 50 ribu.
 */
export const TRIPO_OBJECT_FACES = 150_000;
export const tripoFaces = (v: TripoVariant): Record<string, unknown> => (v.model.startsWith("v") ? { face_limit: TRIPO_OBJECT_FACES } : {});

/** Harga per task dari badan yang akan dikirim; undefined bila kombinasinya tidak dikenal (lalu tidak dikirim). */
export function tripoPrice(endpoint: string, input: Record<string, unknown>): number | undefined {
  const kind = endpoint === TRIPO_IMAGE_TO_3D ? "image" : endpoint === TRIPO_TEXT_TO_3D ? "text" : null;
  if (!kind) return undefined;
  const detailed = input.geometry_quality === "detailed";
  if (input.geometry_quality !== undefined && !detailed) return undefined;
  if (input.texture !== true || input.texture_quality !== "standard") return undefined;
  return TRIPO_VARIANTS.find((v) => v.model === input.model && v.detailed === detailed)?.usd[kind];
}
const PATHS: Readonly<Record<string, string>> = { [TRIPO_IMAGE_TO_3D]: "/generation/image-to-model", [TRIPO_TEXT_TO_3D]: "/generation/text-to-model" };

/**
 * Konfigurasi dari env, atau null bila TRIPO_API_KEY belum diisi atau berisi karakter yang tidak sah.
 * TRIPO_TEST_ORIGIN hanya untuk uji lokal: semua panggilan diarahkan ke server tiruan.
 */
export function tripoConfigFromEnv(env: Record<string, string | undefined> = process.env): TripoConfig | null {
  const key = env.TRIPO_API_KEY?.trim();
  if (!key || /[^\x21-\x7e]/.test(key)) return null;
  const test = env.TRIPO_TEST_ORIGIN?.trim().replace(/\/+$/, "");
  if (test) return URL.canParse(test) ? { auth: `Bearer ${key}`, api: test } : null;
  return { auth: `Bearer ${key}`, api: API };
}

/** Pesan galat dari badan jawaban: teks pendek tanpa baris baru. Isinya tidak dipercaya, hanya ditampilkan sebagai teks. */
const clip = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 300) : "");

const TASK_ID = /^[A-Za-z0-9_-]{1,100}$/;

type Task = { status: string; output?: { model_url?: unknown; pbr_model?: unknown }; error_code?: unknown; error_message?: unknown; files_expired?: unknown };

export function createTripoProvider(cfg: TripoConfig, fetchFn: typeof fetch = fetch): MediaProvider {
  async function call(path: string, init: RequestInit = {}): Promise<{ r: Response; body: Record<string, unknown> | null }> {
    let r: Response;
    try {
      r = await fetchFn(`${cfg.api}${path}`, {
        ...init,
        headers: { Authorization: cfg.auth, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new MediaRetry(m("Tripo tidak dapat dihubungi.", "Tripo is unavailable."), { cause: e });
    }
    const text = await r.text().catch(() => "");
    let body: Record<string, unknown> | null = null;
    try {
      const v: unknown = text ? JSON.parse(text) : null;
      body = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      body = null;
    }
    return { r, body };
  }

  const idOf = (url: string): string => {
    const id = url.startsWith(TRIPO_PREFIX) ? url.slice(TRIPO_PREFIX.length) : "";
    if (!TASK_ID.test(id)) throw new MediaError(m("Permintaan ini bukan milik Tripo.", "This request does not belong to Tripo."));
    return id;
  };

  async function task(id: string): Promise<Task> {
    const { r, body } = await call(`/tasks/${id}`);
    if (r.status === 404) throw new MediaError(m("Permintaan tidak ditemukan di Tripo.", "The request was not found on Tripo."));
    if (r.status === 401) throw new MediaRetry(m("Kunci API Tripo ditolak saat memeriksa status.", "The Tripo API key was rejected while checking the status."));
    if (!r.ok) throw new MediaRetry(m(`Status dari Tripo belum dapat dibaca (${r.status}).`, `The Tripo status could not be read (${r.status}).`));
    const d = body?.data as Task | undefined;
    if (body?.code !== 0 || typeof d?.status !== "string") throw new MediaRetry(m("Respons status dari Tripo tidak dapat dibaca.", "The Tripo status response could not be read."));
    return d;
  }

  return {
    has: (endpoint) => endpoint in PATHS,

    async estimate(endpoint, input) {
      const p = tripoPrice(endpoint, input);
      if (p === undefined) throw new MediaError(m("Biaya tidak dapat dipastikan, sehingga permintaan tidak dikirim.", "The cost could not be confirmed, so the request was not sent."));
      return p;
    },

    async submit(endpoint, input) {
      const path = PATHS[endpoint];
      if (!path) throw new MediaError(m("Model ini tidak tersedia di Tripo.", "This model is not available on Tripo."));
      const { r, body } = await call(path, { method: "POST", body: JSON.stringify(input) });
      const code = body?.code;
      const detail = clip(body?.message);
      if (!r.ok || code !== 0) {
        if (r.status >= 500 || r.status === 429) throw new MediaRetry(m(`Tripo sedang sibuk atau mengalami gangguan (${r.status}). Coba lagi beberapa saat lagi.`, `Tripo is busy or unavailable (${r.status}). Try again shortly.`));
        if (r.status === 401) throw new MediaError(m("Kunci API Tripo ditolak. Super admin perlu memeriksa TRIPO_API_KEY.", "The Tripo API key was rejected. A super admin needs to check TRIPO_API_KEY."));
        if (code === 2010) throw new MediaError(m("Saldo API Tripo tidak mencukupi. Super admin perlu mengisi saldo.", "The Tripo API balance is insufficient. A super admin needs to top it up."));
        if (code === 2008) throw new MediaError(m("Permintaan ditolak oleh moderasi Tripo. Gunakan gambar atau deskripsi lain.", "The request was rejected by Tripo's moderation. Use another image or description."));
        throw new MediaError(m(`Tripo menolak permintaan (${r.status}${typeof code === "number" ? `/${code}` : ""})${detail ? `: ${detail}` : "."}`, `Tripo rejected the request (${r.status}${typeof code === "number" ? `/${code}` : ""})${detail ? `: ${detail}` : "."}`));
      }
      const id = (body?.data as { task_id?: unknown } | undefined)?.task_id;
      if (typeof id !== "string" || !TASK_ID.test(id)) throw new MediaError(m("Respons Tripo tidak memuat nomor tugas.", "The Tripo response did not include a task number."));
      const url = `${TRIPO_PREFIX}${id}`;
      return { requestId: id, statusUrl: url, responseUrl: url, cancelUrl: url };
    },

    async status(statusUrl) {
      const t = await task(idOf(statusUrl));
      switch (t.status) {
        case "queued":
          return { state: "queued" };
        case "running":
          return { state: "running" };
        case "success":
          return { state: "done" };
        case "failed":
        case "banned":
        case "expired": {
          const msg = clip(t.error_message);
          return { state: "failed", error: m(`Tripo gagal membuat model${msg ? `: ${msg}` : ""}. Tidak dikenai biaya; coba lagi dengan gambar atau deskripsi lain.`, `Tripo could not create the model${msg ? `: ${msg}` : ""}. You were not charged; try another image or description.`) };
        }
        case "cancelled":
          return { state: "failed", error: m("Tugas dibatalkan di Tripo.", "The task was cancelled on Tripo.") };
        default:
          return { state: "running" };
      }
    },

    async result(responseUrl) {
      const t = await task(idOf(responseUrl));
      if (t.status !== "success") throw new MediaRetry(m("Hasil Tripo belum siap.", "The Tripo result is not ready yet."));
      if (t.files_expired === true) throw new MediaError(m("File hasil di Tripo sudah kedaluwarsa.", "The result file on Tripo has expired."));
      const url = t.output?.model_url ?? t.output?.pbr_model;
      if (typeof url !== "string" || !URL.canParse(url) || !(url.startsWith("https://") || url.startsWith(`${cfg.api}/`))) {
        throw new MediaError(m("Tripo selesai, tetapi tidak mengirim alamat model.", "Tripo finished but did not return the model address."));
      }
      return url;
    },

    // Tripo tidak punya endpoint pembatalan: task yang sudah dikirim dibiarkan selesai.
    cancel: async () => false,

    download: (url, maxBytes) => downloadLimited(fetchFn, url, maxBytes, "Tripo", `${cfg.api}/`),
    downloadFile: (url, maxBytes, dest) => downloadToFile(fetchFn, url, maxBytes, "Tripo", dest, `${cfg.api}/`),
  };
}

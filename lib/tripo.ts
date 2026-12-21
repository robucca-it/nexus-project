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
// Harga H3.1 bertekstur (developers.tripo3d.ai/en/pricing, 21 Des 2026): gambar ke 3D US$ 0,30, teks ke 3D US$ 0,20 per task.
import { MediaError, MediaRetry, type MediaProvider } from "./mediaProvider.ts";
import { downloadLimited } from "./mediaFetch.ts";

export type TripoConfig = { auth: string; api: string };

const API = "https://openapi.tripo3d.ai/v3";
/** Awalan URL status/hasil yang disimpan di media_jobs untuk job Tripo. */
export const TRIPO_PREFIX = "tripo:";
export const TRIPO_IMAGE_TO_3D = "tripo/v3.1/image-to-model";
export const TRIPO_TEXT_TO_3D = "tripo/v3.1/text-to-model";
/** Batas panjang prompt teks ke 3D di Tripo. */
export const TRIPO_MAX_PROMPT = 1024;
const TIMEOUT_MS = 30_000;
/** Harga perkiraan per task (USD): H3.1 dengan tekstur standar. */
export const TRIPO_PRICES: Readonly<Record<string, number>> = { [TRIPO_IMAGE_TO_3D]: 0.3, [TRIPO_TEXT_TO_3D]: 0.2 };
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
      throw new MediaRetry("Tripo lagi nggak bisa dihubungi.", { cause: e });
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
    if (!TASK_ID.test(id)) throw new MediaError("Permintaan ini bukan milik Tripo.");
    return id;
  };

  async function task(id: string): Promise<Task> {
    const { r, body } = await call(`/tasks/${id}`);
    if (r.status === 404) throw new MediaError("Permintaan nggak ditemukan di Tripo.");
    if (r.status === 401) throw new MediaRetry("Kunci API Tripo ditolak saat cek status.");
    if (!r.ok) throw new MediaRetry(`Status dari Tripo belum bisa dibaca (${r.status}).`);
    const d = body?.data as Task | undefined;
    if (body?.code !== 0 || typeof d?.status !== "string") throw new MediaRetry("Jawaban status dari Tripo nggak terbaca.");
    return d;
  }

  return {
    has: (endpoint) => endpoint in TRIPO_PRICES,

    async estimate(endpoint) {
      const p = TRIPO_PRICES[endpoint];
      if (p === undefined) throw new MediaError("Harganya nggak bisa dipastikan, jadi nggak dikirim.");
      return p;
    },

    async submit(endpoint, input) {
      const path = PATHS[endpoint];
      if (!path) throw new MediaError("Model ini nggak tersedia di Tripo.");
      const { r, body } = await call(path, { method: "POST", body: JSON.stringify(input) });
      const code = body?.code;
      const detail = clip(body?.message);
      if (!r.ok || code !== 0) {
        if (r.status >= 500 || r.status === 429) throw new MediaRetry(`Tripo lagi sibuk atau bermasalah (${r.status}). Coba lagi sebentar.`);
        if (r.status === 401) throw new MediaError("Kunci API Tripo ditolak. Super admin perlu cek TRIPO_API_KEY.");
        if (code === 2010) throw new MediaError("Saldo API Tripo nggak cukup. Super admin perlu isi saldo.");
        if (code === 2008) throw new MediaError("Permintaan ditolak moderasi Tripo. Coba gambar atau deskripsi lain.");
        throw new MediaError(`Tripo menolak permintaan (${r.status}${typeof code === "number" ? `/${code}` : ""})${detail ? `: ${detail}` : "."}`);
      }
      const id = (body?.data as { task_id?: unknown } | undefined)?.task_id;
      if (typeof id !== "string" || !TASK_ID.test(id)) throw new MediaError("Jawaban Tripo nggak berisi nomor task.");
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
          return { state: "failed", error: `Tripo gagal membuat model${msg ? `: ${msg}` : ""}. Nggak ditagih, coba lagi dengan gambar atau deskripsi lain.` };
        }
        case "cancelled":
          return { state: "failed", error: "Task dibatalkan di Tripo." };
        default:
          return { state: "running" };
      }
    },

    async result(responseUrl) {
      const t = await task(idOf(responseUrl));
      if (t.status !== "success") throw new MediaRetry("Hasil Tripo belum siap.");
      if (t.files_expired === true) throw new MediaError("Berkas hasil di Tripo sudah kedaluwarsa.");
      const url = t.output?.model_url ?? t.output?.pbr_model;
      if (typeof url !== "string" || !URL.canParse(url) || !(url.startsWith("https://") || url.startsWith(`${cfg.api}/`))) {
        throw new MediaError("Tripo selesai tapi nggak mengirim alamat model.");
      }
      return url;
    },

    // Tripo tidak punya endpoint pembatalan: task yang sudah dikirim dibiarkan selesai.
    cancel: async () => false,

    download: (url, maxBytes) => downloadLimited(fetchFn, url, maxBytes, "Tripo", `${cfg.api}/`),
  };
}

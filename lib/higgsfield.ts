// Adaptor Higgsfield API (gambar Seedream 5.0 Pro, video Seedance 2.5) untuk lib/mediaProvider.ts.
// Higgsfield punya antrean sendiri, jadi app cukup mencatat request_id dan menanyakan statusnya.
//
// Kontrak yang dipakai (docs.higgsfield.ai dan open.higgsfield.ai, dibaca 2026-12-21):
//   POST {api}/{model}                         header Authorization: Key KEY_ID:KEY_SECRET, badan JSON = masukan model
//     -> { status: "queued", request_id, status_url, cancel_url }
//   GET  {api}/requests/{id}/status            -> { status, request_id, images?: [{url}], video?: {url} }
//        status: queued | in_progress | completed | failed | nsfw | canceled (failed/nsfw: kredit dikembalikan)
//   POST {api}/requests/{id}/cancel            -> 202 bila masih antre, 400 bila sudah diproses
//   Galat kirim: 401 kunci salah, 403 saldo kurang, 400/422 masukan ditolak. Hasil disimpan minimal 7 hari.
// SDK resmi (@higgsfield/client, dipakai di scripts/higgsfield/index.ts) membungkus kontrak yang sama,
// tetapi versi 0.2.6 tidak punya fungsi status/batal untuk request yang sudah ada; karena app menanyakan
// status per kunjungan halaman, adaptor ini memanggil REST langsung lewat fetch (bisa diuji dengan tiruan).
//
// URL status dan batal disusun ulang dari request_id, bukan diambil dari jawaban, supaya kunci hanya
// pernah dikirim ke {api}. Hasil diunduh dari CDN mereka tanpa kunci.
import { MediaError, MediaRetry, type Downloaded, type MediaProvider } from "./mediaProvider.ts";
import { downloadLimited, downloadToFile } from "./mediaFetch.ts";
import { m } from "./i18n.ts";

export type HiggsfieldConfig = { auth: string; api: string };

const API = "https://api.higgsfield.ai";
/** Awalan URL status/hasil/batal yang disimpan di media_jobs untuk job Higgsfield. */
export const HF_PREFIX = "hf:";
const TIMEOUT_MS = 30_000;

/**
 * Harga perkiraan (USD). Seedream 5.0 Pro: US$ 0,054 per gambar 1.5K (harga di halaman model).
 * Seedance 2.5 720p: harga per detik belum tercantum di dokumentasi (hanya 480p US$ 0,1177/detik dan
 * 1080p US$ 0,6518/detik). Angka US$ 0,264/detik dari tagihan asli: video uji 5 detik 720p dengan suara
 * ditagih US$ 1,32 (dilaporkan Hans, 21 Des 2026). Tanpa suara mungkin lebih murah; belum dicek.
 */
export const HF_PRICES: Readonly<Record<string, { perImage: number } | { perSecond: number }>> = {
  "bytedance/seedream/v5.0/pro/text-to-image": { perImage: 0.054 },
  "bytedance/seedream/v5.0/pro/edit": { perImage: 0.054 },
  "bytedance/seedance-2.5/text-to-video": { perSecond: 0.264 },
  "bytedance/seedance-2.5/image-to-video": { perSecond: 0.264 },
};

/**
 * Konfigurasi dari env, atau null bila HF_CREDENTIALS (format KEY_ID:KEY_SECRET) belum diisi atau tidak sah.
 * HF_TEST_ORIGIN hanya untuk uji lokal: semua panggilan diarahkan ke server tiruan.
 */
export function higgsfieldConfigFromEnv(env: Record<string, string | undefined> = process.env): HiggsfieldConfig | null {
  const cred = env.HF_CREDENTIALS?.trim();
  if (!cred || /[^\x21-\x7e]/.test(cred)) return null;
  const parts = cred.split(":");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const test = env.HF_TEST_ORIGIN?.trim().replace(/\/+$/, "");
  if (test) return URL.canParse(test) ? { auth: `Key ${cred}`, api: test } : null;
  return { auth: `Key ${cred}`, api: API };
}

/** Pesan galat dari badan jawaban: teks pendek tanpa baris baru. Isinya tidak dipercaya, hanya ditampilkan sebagai teks. */
function detailOf(body: unknown): string {
  const d = (body as { detail?: unknown } | null)?.detail;
  let msg = "";
  if (typeof d === "string") msg = d;
  else if (Array.isArray(d)) msg = d.map((x) => (typeof (x as { msg?: unknown })?.msg === "string" ? (x as { msg: string }).msg : "")).filter(Boolean).join("; ");
  return msg.replace(/\s+/g, " ").trim().slice(0, 300);
}

const REQUEST_ID = /^[A-Za-z0-9-]{1,100}$/;

export function createHiggsfieldProvider(cfg: HiggsfieldConfig, fetchFn: typeof fetch = fetch): MediaProvider {
  async function call(path: string, init: RequestInit = {}): Promise<{ r: Response; body: unknown }> {
    let r: Response;
    try {
      r = await fetchFn(`${cfg.api}${path}`, {
        ...init,
        headers: { Authorization: cfg.auth, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new MediaRetry(m("Higgsfield tidak dapat dihubungi.", "Higgsfield is unavailable."), { cause: e });
    }
    const text = await r.text().catch(() => "");
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { r, body };
  }

  const idOf = (url: string): string => {
    const id = url.startsWith(HF_PREFIX) ? url.slice(HF_PREFIX.length) : "";
    if (!REQUEST_ID.test(id)) throw new MediaError(m("Permintaan ini bukan milik Higgsfield.", "This request does not belong to Higgsfield."));
    return id;
  };

  async function statusOf(id: string): Promise<{ status: string; images?: { url?: unknown }[]; video?: { url?: unknown } }> {
    const { r, body } = await call(`/requests/${id}/status`);
    if (r.status === 404) throw new MediaError(m("Permintaan tidak ditemukan di Higgsfield.", "The request was not found on Higgsfield."));
    if (!r.ok) throw new MediaRetry(m(`Status dari Higgsfield belum dapat dibaca (${r.status}).`, `The Higgsfield status could not be read (${r.status}).`));
    const b = body as { status?: unknown } | null;
    if (typeof b?.status !== "string") throw new MediaRetry(m("Respons status dari Higgsfield tidak dapat dibaca.", "The Higgsfield status response could not be read."));
    return b as { status: string };
  }

  return {
    has: (endpoint) => endpoint in HF_PRICES,

    async estimate(endpoint, input) {
      const p = HF_PRICES[endpoint];
      if (!p) throw new MediaError(m("Biaya tidak dapat dipastikan, sehingga permintaan tidak dikirim.", "The cost could not be confirmed, so the request was not sent."));
      if ("perImage" in p) return p.perImage;
      const sec = Number(input.duration);
      if (!Number.isInteger(sec) || sec < 4 || sec > 30) throw new MediaError(m("Durasi video tidak valid.", "Invalid video duration."));
      return Math.round(p.perSecond * sec * 100) / 100;
    },

    async submit(endpoint, input) {
      if (!(endpoint in HF_PRICES)) throw new MediaError(m("Model ini tidak tersedia di Higgsfield.", "This model is not available on Higgsfield."));
      const { r, body } = await call(`/${endpoint}`, { method: "POST", body: JSON.stringify(input) });
      const detail = detailOf(body);
      if (!r.ok) {
        if (r.status >= 500 || r.status === 429) throw new MediaRetry(m(`Higgsfield sedang sibuk atau mengalami gangguan (${r.status}).`, `Higgsfield is busy or unavailable (${r.status}).`));
        if (r.status === 401) throw new MediaError(m("Kunci API Higgsfield ditolak. Super admin perlu memeriksa HF_CREDENTIALS.", "The Higgsfield API key was rejected. A super admin needs to check HF_CREDENTIALS."));
        if (r.status === 403) throw new MediaError(m("Saldo API Higgsfield tidak mencukupi. Super admin perlu mengisi saldo.", "The Higgsfield API balance is insufficient. A super admin needs to top it up."));
        throw new MediaError(m(`Higgsfield menolak permintaan (${r.status})${detail ? `: ${detail}` : "."}`, `Higgsfield rejected the request (${r.status})${detail ? `: ${detail}` : "."}`));
      }
      const id = (body as { request_id?: unknown } | null)?.request_id;
      if (typeof id !== "string" || !REQUEST_ID.test(id)) throw new MediaError(m("Respons Higgsfield tidak memuat nomor permintaan.", "The Higgsfield response did not include a request number."));
      const url = `${HF_PREFIX}${id}`;
      return { requestId: id, statusUrl: url, responseUrl: url, cancelUrl: url };
    },

    async status(statusUrl) {
      const s = await statusOf(idOf(statusUrl));
      switch (s.status) {
        case "queued":
          return { state: "queued" };
        case "in_progress":
          return { state: "running" };
        case "completed":
          return { state: "done" };
        case "nsfw":
          return { state: "failed", error: m("Ditolak oleh moderasi Higgsfield. Ubah deskripsinya. Kredit dikembalikan.", "Rejected by Higgsfield's moderation. Change the description. Credits were refunded.") };
        case "failed":
          return { state: "failed", error: m("Higgsfield gagal membuat hasil. Kredit dikembalikan; kirim ulang permintaan.", "Higgsfield could not generate the result. Credits were refunded; submit the request again.") };
        case "canceled":
          return { state: "failed", error: m("Permintaan dibatalkan di Higgsfield.", "The request was cancelled on Higgsfield.") };
        default:
          return { state: "running" };
      }
    },

    async result(responseUrl, kind) {
      const s = await statusOf(idOf(responseUrl));
      if (s.status !== "completed") throw new MediaRetry(m("Hasil Higgsfield belum siap.", "The Higgsfield result is not ready yet."));
      const url = kind === "image" ? s.images?.[0]?.url : s.video?.url;
      if (typeof url !== "string" || !url.startsWith("https://") || !URL.canParse(url)) throw new MediaError(m("Higgsfield selesai, tetapi tidak mengirim alamat hasil.", "Higgsfield finished but did not return the result address."));
      return url;
    },

    async cancel(cancelUrl) {
      const { r } = await call(`/requests/${idOf(cancelUrl)}/cancel`, { method: "POST" });
      if (r.status === 202 || r.ok) return true;
      if (r.status === 400 || r.status === 409) return false;
      if (r.status >= 500 || r.status === 429) throw new MediaRetry(m(`Higgsfield sedang sibuk (${r.status}). Coba lagi.`, `Higgsfield is busy (${r.status}). Try again.`));
      throw new MediaError(m(`Higgsfield menolak pembatalan (${r.status}).`, `Higgsfield rejected the cancellation (${r.status}).`));
    },

    download: (url, maxBytes): Promise<Downloaded> => downloadLimited(fetchFn, url, maxBytes, "Higgsfield", `${cfg.api}/`),
    downloadFile: (url, maxBytes, dest) => downloadToFile(fetchFn, url, maxBytes, "Higgsfield", dest, `${cfg.api}/`),
  };
}

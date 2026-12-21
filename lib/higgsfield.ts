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

export type HiggsfieldConfig = { auth: string; api: string };

const API = "https://api.higgsfield.ai";
/** Awalan URL status/hasil/batal yang disimpan di media_jobs untuk job Higgsfield. */
export const HF_PREFIX = "hf:";
const TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 180_000;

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
      throw new MediaRetry("Higgsfield lagi nggak bisa dihubungi.", { cause: e });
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
    if (!REQUEST_ID.test(id)) throw new MediaError("Permintaan ini bukan milik Higgsfield.");
    return id;
  };

  async function statusOf(id: string): Promise<{ status: string; images?: { url?: unknown }[]; video?: { url?: unknown } }> {
    const { r, body } = await call(`/requests/${id}/status`);
    if (r.status === 404) throw new MediaError("Permintaan nggak ditemukan di Higgsfield.");
    if (!r.ok) throw new MediaRetry(`Status dari Higgsfield belum bisa dibaca (${r.status}).`);
    const b = body as { status?: unknown } | null;
    if (typeof b?.status !== "string") throw new MediaRetry("Jawaban status dari Higgsfield nggak terbaca.");
    return b as { status: string };
  }

  return {
    has: (endpoint) => endpoint in HF_PRICES,

    async estimate(endpoint, input) {
      const p = HF_PRICES[endpoint];
      if (!p) throw new MediaError("Harganya nggak bisa dipastikan, jadi nggak dikirim.");
      if ("perImage" in p) return p.perImage;
      const sec = Number(input.duration);
      if (!Number.isInteger(sec) || sec < 4 || sec > 30) throw new MediaError("Durasi video nggak sah.");
      return Math.round(p.perSecond * sec * 100) / 100;
    },

    async submit(endpoint, input) {
      if (!(endpoint in HF_PRICES)) throw new MediaError("Model ini nggak tersedia di Higgsfield.");
      const { r, body } = await call(`/${endpoint}`, { method: "POST", body: JSON.stringify(input) });
      const detail = detailOf(body);
      if (!r.ok) {
        if (r.status >= 500 || r.status === 429) throw new MediaRetry(`Higgsfield lagi sibuk atau bermasalah (${r.status}).`);
        if (r.status === 401) throw new MediaError("Kunci API Higgsfield ditolak. Super admin perlu cek HF_CREDENTIALS.");
        if (r.status === 403) throw new MediaError("Saldo API Higgsfield nggak cukup. Super admin perlu isi saldo.");
        throw new MediaError(`Higgsfield menolak permintaan (${r.status})${detail ? `: ${detail}` : "."}`);
      }
      const id = (body as { request_id?: unknown } | null)?.request_id;
      if (typeof id !== "string" || !REQUEST_ID.test(id)) throw new MediaError("Jawaban Higgsfield nggak berisi nomor permintaan.");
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
          return { state: "failed", error: "Ditolak moderasi Higgsfield. Ubah deskripsinya. Kredit dikembalikan." };
        case "failed":
          return { state: "failed", error: "Higgsfield gagal membuatnya. Kredit dikembalikan, coba kirim ulang." };
        case "canceled":
          return { state: "failed", error: "Permintaan dibatalkan di Higgsfield." };
        default:
          return { state: "running" };
      }
    },

    async result(responseUrl, kind) {
      const s = await statusOf(idOf(responseUrl));
      if (s.status !== "completed") throw new MediaRetry("Hasil Higgsfield belum siap.");
      const url = kind === "image" ? s.images?.[0]?.url : s.video?.url;
      if (typeof url !== "string" || !url.startsWith("https://") || !URL.canParse(url)) throw new MediaError("Higgsfield selesai tapi nggak mengirim alamat hasil.");
      return url;
    },

    async cancel(cancelUrl) {
      const { r } = await call(`/requests/${idOf(cancelUrl)}/cancel`, { method: "POST" });
      if (r.status === 202 || r.ok) return true;
      if (r.status === 400 || r.status === 409) return false;
      if (r.status >= 500 || r.status === 429) throw new MediaRetry(`Higgsfield lagi sibuk (${r.status}). Coba lagi.`);
      throw new MediaError(`Higgsfield menolak pembatalan (${r.status}).`);
    },

    async download(url, maxBytes): Promise<Downloaded> {
      if (!url.startsWith("https://") && !url.startsWith(`${cfg.api}/`)) throw new MediaError("Alamat hasil nggak sah.");
      let r: Response;
      try {
        // Tanpa header Authorization: hasil ada di CDN, kunci tidak boleh ikut terkirim.
        r = await fetchFn(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      } catch (e) {
        throw new MediaRetry("Hasil dari Higgsfield gagal diunduh.", { cause: e });
      }
      if (!r.ok) {
        await r.body?.cancel().catch(() => {});
        if (r.status >= 500 || r.status === 429) throw new MediaRetry(`Unduh hasil gagal (${r.status}).`);
        throw new MediaError(`Hasil di Higgsfield nggak bisa diunduh (${r.status}).`);
      }
      const len = Number(r.headers.get("content-length"));
      if (len > maxBytes) {
        await r.body?.cancel().catch(() => {});
        throw new MediaError("Berkas hasil terlalu besar untuk disimpan.");
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      const reader = r.body?.getReader();
      if (!reader) throw new MediaRetry("Hasil dari Higgsfield kosong.");
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new MediaError("Berkas hasil terlalu besar untuk disimpan.");
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(size);
      let at = 0;
      for (const c of chunks) {
        bytes.set(c, at);
        at += c.byteLength;
      }
      return { bytes, mime: r.headers.get("content-type") ?? "" };
    },
  };
}

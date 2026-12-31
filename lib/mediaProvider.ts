// Penyedia generate gambar, video, dan model 3D (keputusan Hans 2026-12-21):
//   - Google Gemini API langsung: Nano Banana 3 (gambar).
//   - Higgsfield API: Seedream 5.0 Pro (gambar) dan Seedance 2.5 (video). Lihat lib/higgsfield.ts.
//   - Tripo API: model 3D (GLB) dari satu gambar. Lihat lib/tripo.ts.
// fal.ai tidak dipakai lagi (akun dikunci, 2026-12-20). Lapisan ini sengaja tipis (harga, kirim, status,
// hasil, batal, unduh) supaya penyedia bisa diganti tanpa menyentuh lib/media.ts. `mediaProvider()`
// memilih jalur per model. Tidak bergantung pada Next.js supaya bisa diuji langsung.
//
// Gemini menjawab generateContent secara langsung (tanpa antrean), jadi "kirim" menjalankan panggilan
// di latar belakang proses ini dan menyimpan hasilnya di memori sampai lib/media.ts mengambilnya.
// Bila server restart di tengah jalan, hasilnya hilang dan job ditandai gagal.
//
// Kontrak Gemini API yang dipakai (ai.google.dev dan aistudio.google.com, dibaca 2026-12-20):
//   POST {api}/v1beta/models/{model}:generateContent   header x-goog-api-key
//        { contents: [{ parts: [{ text }, { inline_data: { mime_type, data } }?] }],
//          generationConfig: { responseModalities: ["TEXT","IMAGE"], imageConfig: { aspectRatio?, imageSize: "1K" } } }
//     -> { candidates: [{ content: { parts: [{ inlineData: { mimeType, data } }] }, finishReason }], promptFeedback? }
//   GET  {api}/v1beta/models/{model}                    -> data model (dipakai skrip cek kunci, tidak ditagih)
// Model gemini-nano-banana-3: hanya tier berbayar, US$ 0,0336 per gambar 1K + token masukan dan thinking.

import { randomUUID } from "node:crypto";
import { createHiggsfieldProvider, higgsfieldConfigFromEnv, HF_PREFIX } from "./higgsfield.ts";
import { createTripoProvider, tripoConfigFromEnv, TRIPO_PREFIX } from "./tripo.ts";
import { m } from "./i18n.ts";

/** Kegagalan yang tidak akan membaik bila diulang (ditolak penyedia, hasil tidak sah). Pesannya boleh ditampilkan. */
export class MediaError extends Error {}
/** Kegagalan sementara (jaringan, 5xx, 429): boleh dicoba lagi. */
export class MediaRetry extends Error {}

export type Submitted = { requestId: string; statusUrl: string; responseUrl: string; cancelUrl: string };
export type RemoteState = { state: "queued" | "running" | "done" } | { state: "failed"; error: string };
export type Downloaded = { bytes: Uint8Array; mime: string };
/** Pesan bila hasil melewati batas ukuran. Job dengan pesan ini boleh dicoba simpan ulang (lib/media.ts `retryJob`). */
export const TOO_LARGE = m("File hasil terlalu besar untuk disimpan.", "The result file is too large to save.");

export type MediaProvider = {
  /** Model (endpoint) ini bisa dipakai karena kunci penyedianya terpasang. */
  has(endpoint: string): boolean;
  /** Perkiraan biaya (USD) untuk masukan yang persis akan dikirim. Tidak ditagih. */
  estimate(endpoint: string, input: Record<string, unknown>): Promise<number>;
  submit(endpoint: string, input: Record<string, unknown>): Promise<Submitted>;
  status(statusUrl: string): Promise<RemoteState>;
  /** Alamat hasil untuk `download`. */
  result(responseUrl: string, kind: "image" | "video" | "model"): Promise<string>;
  /** true = dibatalkan sebelum diproses (tidak ditagih); false = sudah berjalan atau selesai. */
  cancel(cancelUrl: string): Promise<boolean>;
  download(url: string, maxBytes: number): Promise<Downloaded>;
  /**
   * Unduh langsung ke berkas `dest` di disk, tanpa memuat isinya ke memori (hasil besar seperti model 3D).
   * Hanya penyedia yang hasilnya berupa URL CDN; `dest` dihapus bila gagal.
   */
  downloadFile?(url: string, maxBytes: number, dest: string): Promise<{ size: number }>;
};

/** Masukan satu permintaan gambar (dibentuk lib/media.ts `inputFor`). */
export type ImageInput = { prompt: string; aspectRatio?: string; imageSize: "1K"; sourceUrl?: string | null; /** Salinan gambar acuan dengan area yang diubah diberi cat. */ markedUrl?: string | null; /** Beberapa foto acuan, menggantikan sourceUrl. */ photoUrls?: string[] };

export type GeminiConfig = { key: string; api: string };

const API = "https://generativelanguage.googleapis.com";
/** Harga perkiraan per permintaan (USD): US$ 0,0336 per gambar 1K, ditambah ruang untuk token masukan dan thinking. */
export const PRICES: Readonly<Record<string, number>> = { "gemini-nano-banana-3": 0.05 };
const GENERATE_TIMEOUT_MS = 240_000;
const FETCH_SOURCE_TIMEOUT_MS = 60_000;
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
/** Hasil yang tidak diambil dalam sehari dibuang dari memori (lib/media.ts menganggap job itu hilang). */
const KEEP_MS = 25 * 60 * 60 * 1000;
const LOCAL = "gemini:";

/**
 * Konfigurasi dari env, atau null bila GEMINI_API_KEY belum diisi. GEMINI_TEST_ORIGIN hanya untuk uji
 * lokal: semua panggilan ke Gemini diarahkan ke satu server tiruan.
 */
export function geminiConfigFromEnv(env: Record<string, string | undefined> = process.env): GeminiConfig | null {
  const key = env.GEMINI_API_KEY?.trim();
  if (!key || /[^\x21-\x7e]/.test(key)) return null;
  const test = env.GEMINI_TEST_ORIGIN?.trim().replace(/\/+$/, "");
  if (test) return URL.canParse(test) ? { key, api: test } : null;
  return { key, api: API };
}

/** Pesan galat dari badan jawaban penyedia: teks pendek tanpa baris baru. Isinya tidak dipercaya, hanya ditampilkan sebagai teks. */
function detailOf(body: unknown): string {
  const e = (body as { error?: { message?: unknown } } | null)?.error;
  const msg = typeof e?.message === "string" ? e.message : "";
  return msg.replace(/\s+/g, " ").trim().slice(0, 300);
}

async function json(r: Response): Promise<unknown> {
  try {
    return await r.json();
  } catch {
    return null;
  }
}

/** Jenis gambar dari isinya: hanya yang diterima Gemini sebagai acuan. */
function imageMime(b: Uint8Array): string | null {
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

type Run = { state: "running"; at: number } | { state: "done"; at: number; bytes: Uint8Array; mime: string } | { state: "failed"; at: number; error: string };

export function createGeminiProvider(cfg: GeminiConfig, fetchFn: typeof fetch = fetch, runs: Map<string, Run> = new Map()): MediaProvider & { idle(): Promise<void> } {
  const pending = new Set<Promise<void>>();

  async function call(url: string, init: RequestInit, timeout: number): Promise<Response> {
    try {
      return await fetchFn(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeout) });
    } catch (e) {
      throw new MediaRetry(m("Google Gemini tidak dapat dihubungi.", "Google Gemini is unavailable."), { cause: e });
    }
  }

  /** Gambar acuan dari storage proyek (URL bertanda tangan); tanpa kunci Gemini. */
  async function source(url: string): Promise<{ mime: string; data: string }> {
    const r = await call(url, {}, FETCH_SOURCE_TIMEOUT_MS);
    if (!r.ok) {
      await r.body?.cancel().catch(() => {});
      throw new MediaError(m(`Gambar acuan tidak dapat diambil dari penyimpanan (${r.status}).`, `The reference image could not be retrieved from storage (${r.status}).`));
    }
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.byteLength > MAX_SOURCE_BYTES) throw new MediaError(m("Ukuran gambar acuan melebihi batas (maksimal 20 MB).", "The reference image is too large (maximum 20 MB)."));
    const mime = imageMime(bytes);
    if (!mime) throw new MediaError(m("Gambar acuan harus berupa JPG, PNG, atau WebP.", "The reference image must be a JPG, PNG, or WebP."));
    return { mime, data: Buffer.from(bytes).toString("base64") };
  }

  async function generate(model: string, input: ImageInput): Promise<{ bytes: Uint8Array; mime: string }> {
    const parts: Record<string, unknown>[] = [{ text: input.prompt }];
    for (const url of input.photoUrls ?? [input.sourceUrl, input.markedUrl]) {
      if (!url) continue;
      const s = await source(url);
      parts.push({ inline_data: { mime_type: s.mime, data: s.data } });
    }
    const imageConfig: Record<string, string> = { imageSize: input.imageSize };
    if (input.aspectRatio) imageConfig.aspectRatio = input.aspectRatio;
    const r = await call(`${cfg.api}/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": cfg.key, "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig } }),
    }, GENERATE_TIMEOUT_MS);
    const b = (await json(r)) as {
      candidates?: { content?: { parts?: { text?: unknown; inlineData?: { mimeType?: unknown; data?: unknown }; inline_data?: { mime_type?: unknown; data?: unknown } }[] }; finishReason?: unknown }[];
      promptFeedback?: { blockReason?: unknown };
    } | null;
    if (!r.ok) {
      const detail = detailOf(b);
      if (r.status >= 500 || r.status === 429) throw new MediaRetry(m(`Google Gemini sedang sibuk atau mengalami gangguan (${r.status})${detail ? `: ${detail}` : "."}`, `Google Gemini is busy or unavailable (${r.status})${detail ? `: ${detail}` : "."}`));
      if (r.status === 401 || r.status === 403) throw new MediaError(m(`Kunci API Gemini ditolak (${r.status}). Super admin perlu memeriksa kunci dan penagihan${detail ? `: ${detail}` : "."}`, `The Gemini API key was rejected (${r.status}). A super admin needs to check the key and billing${detail ? `: ${detail}` : "."}`));
      throw new MediaError(m(`Google menolak permintaan (${r.status})${detail ? `: ${detail}` : "."}`, `Google rejected the request (${r.status})${detail ? `: ${detail}` : "."}`));
    }
    if (typeof b?.promptFeedback?.blockReason === "string") throw new MediaError(m(`Ditolak filter keamanan Google (${b.promptFeedback.blockReason.slice(0, 40)}). Ubah deskripsinya.`, `Blocked by Google's safety filter (${b.promptFeedback.blockReason.slice(0, 40)}). Change the description.`));
    const cand = b?.candidates?.[0];
    for (const p of cand?.content?.parts ?? []) {
      const data = p.inlineData?.data ?? p.inline_data?.data;
      if (typeof data !== "string" || data.length === 0) continue;
      const bytes = new Uint8Array(Buffer.from(data, "base64"));
      const mime = imageMime(bytes);
      if (!mime) throw new MediaError(m("Format gambar dari Google tidak didukung.", "Google returned an unsupported image format."));
      return { bytes, mime };
    }
    const reason = typeof cand?.finishReason === "string" ? cand.finishReason : "";
    if (reason && reason !== "STOP") throw new MediaError(m(`Google tidak membuat gambar ini (${reason.slice(0, 40)}). Ubah deskripsinya.`, `Google did not generate the image (${reason.slice(0, 40)}). Change the description.`));
    const text = cand?.content?.parts?.map((p) => (typeof p.text === "string" ? p.text : "")).join(" ").replace(/\s+/g, " ").trim().slice(0, 200);
    throw new MediaError(m(`Google tidak mengembalikan gambar${text ? `: ${text}` : "."}`, `Google did not return an image${text ? `: ${text}` : "."}`));
  }

  async function run(id: string, model: string, input: ImageInput) {
    let error = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const out = await generate(model, input);
        runs.set(id, { state: "done", at: Date.now(), ...out });
        return;
      } catch (e) {
        error = e instanceof MediaError || e instanceof MediaRetry ? e.message : m("Gambar gagal dibuat.", "The image could not be generated.");
        if (!(e instanceof MediaError || e instanceof MediaRetry)) console.error("[media] gemini:", e);
        // Sekali coba lagi untuk gangguan sementara; penolakan tidak diulang.
        if (!(e instanceof MediaRetry)) break;
        if (attempt === 1) await new Promise((r) => setTimeout(r, 5000));
      }
    }
    runs.set(id, { state: "failed", at: Date.now(), error });
  }

  const local = (url: string): string | null => (url.startsWith(LOCAL) ? url.slice(LOCAL.length) : null);

  return {
    has: (endpoint) => endpoint in PRICES,

    async estimate(endpoint) {
      const usd = PRICES[endpoint];
      if (!(usd > 0)) throw new MediaError(m("Biaya tidak dapat dipastikan, sehingga permintaan tidak dikirim.", "The cost could not be confirmed, so the request was not sent."));
      return usd;
    },

    async submit(endpoint, input) {
      if (!(endpoint in PRICES)) throw new MediaError(m("Model ini tidak tersedia di Google Gemini.", "This model is not available on Google Gemini."));
      const now = Date.now();
      for (const [k, v] of runs) if (now - v.at > KEEP_MS) runs.delete(k);
      const id = randomUUID();
      runs.set(id, { state: "running", at: now });
      const p = run(id, endpoint, input as ImageInput).finally(() => pending.delete(p));
      pending.add(p);
      const url = `${LOCAL}${id}`;
      return { requestId: id, statusUrl: url, responseUrl: url, cancelUrl: url };
    },

    async status(statusUrl) {
      const id = local(statusUrl);
      // Job yang dikirim lewat fal.ai sebelum pindah penyedia tidak bisa dilanjutkan.
      if (id === null) return { state: "failed", error: m("Permintaan lama melalui fal.ai tidak dapat dilanjutkan. Kirim ulang.", "This earlier fal.ai request cannot be resumed. Submit it again.") };
      const r = runs.get(id);
      if (!r) return { state: "failed", error: m("Proses terhenti karena server dimulai ulang. Kirim ulang.", "The process stopped because the server restarted. Submit it again.") };
      if (r.state === "failed") return { state: "failed", error: r.error };
      return { state: r.state };
    },

    async result(responseUrl, kind) {
      if (kind !== "image" || local(responseUrl) === null) throw new MediaError(m("Hasil ini tidak dapat diambil.", "This result cannot be retrieved."));
      return responseUrl;
    },

    // Panggilan ke Gemini tidak bisa dihentikan setelah dikirim.
    async cancel() {
      return false;
    },

    async download(url, maxBytes) {
      const id = local(url);
      const r = id === null ? undefined : runs.get(id);
      if (!r || r.state !== "done") throw new MediaError(m("Hasil sudah tidak tersedia di server. Kirim ulang.", "The result is no longer on the server. Submit it again."));
      if (r.bytes.byteLength > maxBytes) throw new MediaError(TOO_LARGE);
      // Dihapus setelah lib/media.ts selesai menyimpan: bila penyimpanan gagal, percobaan ulang masih menemukannya.
      setTimeout(() => runs.delete(id!), 10 * 60 * 1000).unref?.();
      return { bytes: r.bytes, mime: r.mime };
    },

    /** Untuk uji: tunggu semua panggilan latar belakang selesai. */
    async idle() {
      while (pending.size) await Promise.all([...pending]);
    },
  };
}

/**
 * Gabungkan jalur penyedia: tiap model ke penyedianya, tiap job ke penyedia yang menerimanya (dari awalan
 * URL-nya). Alamat hasil dicatat sebentar supaya unduhannya lewat penyedia yang sama.
 */
export function createMediaRouter(gemini: MediaProvider | null, higgsfield: MediaProvider | null, tripo: MediaProvider | null = null): MediaProvider {
  const all = [higgsfield, tripo, gemini].filter((p): p is MediaProvider => p !== null);
  const forEndpoint = (endpoint: string): MediaProvider => {
    const p = all.find((x) => x.has(endpoint));
    if (!p) throw new MediaError(m("Model ini belum aktif: kunci penyedia belum diatur.", "This model is not enabled: the provider key is not set."));
    return p;
  };
  const forJob = (url: string): MediaProvider | null => (url.startsWith(HF_PREFIX) ? higgsfield : url.startsWith(TRIPO_PREFIX) ? tripo : gemini);
  const owner = new Map<string, MediaProvider>();
  const gone = m("Kunci penyedia untuk permintaan ini sudah dilepas.", "The provider key for this request has been removed.");
  return {
    has: (endpoint) => all.some((p) => p.has(endpoint)),
    estimate: async (endpoint, input) => forEndpoint(endpoint).estimate(endpoint, input),
    submit: async (endpoint, input) => forEndpoint(endpoint).submit(endpoint, input),
    async status(url) {
      const p = forJob(url);
      return p ? p.status(url) : { state: "failed", error: gone };
    },
    async result(url, kind) {
      const p = forJob(url);
      if (!p) throw new MediaError(gone);
      const out = await p.result(url, kind);
      if (owner.size > 100) owner.clear();
      owner.set(out, p);
      return out;
    },
    async cancel(url) {
      const p = forJob(url);
      return p ? p.cancel(url) : false;
    },
    async download(url, maxBytes) {
      // Hasil Gemini ada di memori ("gemini:"); hasil Higgsfield dan Tripo berupa URL https di CDN mereka.
      const p = url.startsWith(LOCAL) ? gemini : (owner.get(url) ?? higgsfield ?? tripo);
      owner.delete(url);
      if (!p) throw new MediaError(gone);
      return p.download(url, maxBytes);
    },
    async downloadFile(url, maxBytes, dest) {
      const p = url.startsWith(LOCAL) ? null : (owner.get(url) ?? higgsfield ?? tripo);
      owner.delete(url);
      if (!p?.downloadFile) throw new MediaError(gone);
      return p.downloadFile(url, maxBytes, dest);
    },
  };
}

let cached: MediaProvider | null | undefined;
// Next.js memuat modul ini terpisah untuk halaman dan untuk instrumentation.ts (WhatsApp). Hasil Gemini hanya ada di
// memori, jadi harus satu Map untuk keduanya: job dari WhatsApp juga dimajukan saat halaman Pembuatan media terbuka.
const geminiRuns: Map<string, Run> = ((globalThis as { __nartaGeminiRuns?: Map<string, Run> }).__nartaGeminiRuns ??= new Map());

/** Penyedia dari env; null bila GEMINI_API_KEY, HF_CREDENTIALS, dan TRIPO_API_KEY semuanya belum diisi (halaman Generate menampilkan "belum aktif"). */
export function mediaProvider(): MediaProvider | null {
  if (cached === undefined) {
    const g = geminiConfigFromEnv();
    const h = higgsfieldConfigFromEnv();
    const t = tripoConfigFromEnv();
    cached = g || h || t ? createMediaRouter(g ? createGeminiProvider(g, fetch, geminiRuns) : null, h ? createHiggsfieldProvider(h) : null, t ? createTripoProvider(t) : null) : null;
  }
  return cached;
}

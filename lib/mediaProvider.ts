// Penyedia generate gambar dan video. Saat ini satu adaptor: fal.ai (antrean HTTP).
// Lapisan ini sengaja tipis (perkiraan harga, kirim, status, hasil, batal, unduh) supaya penyedia
// bisa diganti tanpa menyentuh lib/media.ts. Tidak bergantung pada Next.js supaya bisa diuji langsung.
//
// Kontrak fal.ai yang dipakai (dokumentasi resmi, dibaca 2026-12-14):
//   POST {queue}/{endpoint}                      -> { request_id, status_url, response_url, cancel_url }
//   GET  status_url                              -> { status: IN_QUEUE | IN_PROGRESS | COMPLETED, error? }
//   GET  response_url                            -> keluaran model: images[0].url atau video.url
//   PUT  cancel_url                              -> 200 dibatalkan sebelum jalan; 202 sedang jalan
//   POST {api}/v1/models/pricing/estimate        -> { status, confidence, cost_subtotal: "0.080000000", items[] }
//   GET  {api}/v1/models/pricing?endpoint_id=     -> { prices: [{ endpoint_id, unit_price, unit, currency }] }  (cadangan bila perkiraan belum didukung)
// Header: `Authorization: Key <kunci>`. Kunci TIDAK pernah dikirim ke host media.

/** Kegagalan yang tidak akan membaik bila diulang (ditolak penyedia, hasil tidak sah). Pesannya boleh ditampilkan. */
export class MediaError extends Error {}
/** Kegagalan sementara (jaringan, 5xx, 429): boleh dicoba lagi. */
export class MediaRetry extends Error {}

export type Submitted = { requestId: string; statusUrl: string; responseUrl: string; cancelUrl: string };
export type RemoteState = { state: "queued" | "running" | "done" } | { state: "failed"; error: string };
export type Downloaded = { bytes: Uint8Array; mime: string };

export type MediaProvider = {
  /** Perkiraan biaya (USD) untuk masukan yang persis akan dikirim. Tidak ditagih. */
  estimate(endpoint: string, input: Record<string, unknown>): Promise<number>;
  submit(endpoint: string, input: Record<string, unknown>): Promise<Submitted>;
  status(statusUrl: string): Promise<RemoteState>;
  /** URL media hasil (sudah diperiksa host-nya). */
  result(responseUrl: string, kind: "image" | "video"): Promise<string>;
  /** true = dibatalkan sebelum diproses (tidak ditagih); false = sudah berjalan atau selesai. */
  cancel(cancelUrl: string): Promise<boolean>;
  download(url: string, maxBytes: number): Promise<Downloaded>;
};

export type FalConfig = { key: string; queue: string; api: string; mediaHost: RegExp; allowHttp: boolean };

const QUEUE = "https://queue.fal.run";
const API = "https://api.fal.ai";
const API_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;

/**
 * Konfigurasi dari env, atau null bila FAL_KEY belum diisi. FAL_TEST_ORIGIN hanya untuk uji lokal:
 * semua permintaan (antrean, harga, media) diarahkan ke satu server tiruan.
 */
export function falConfigFromEnv(env: Record<string, string | undefined> = process.env): FalConfig | null {
  const key = env.FAL_KEY?.trim();
  if (!key || /[^\x21-\x7e]/.test(key)) return null;
  const test = env.FAL_TEST_ORIGIN?.trim().replace(/\/+$/, "");
  if (test) {
    if (!URL.canParse(test)) return null;
    const host = new URL(test).host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return { key, queue: test, api: test, mediaHost: new RegExp(`^${host}$`), allowHttp: true };
  }
  return { key, queue: QUEUE, api: API, mediaHost: /(^|\.)fal\.media$/, allowHttp: false };
}

/** Pesan galat dari badan jawaban penyedia: teks pendek tanpa baris baru. Isinya tidak dipercaya, hanya ditampilkan sebagai teks. */
function detailOf(body: unknown): string {
  const pick = (v: unknown): string => {
    if (typeof v === "string") return v;
    if (Array.isArray(v)) return v.map(pick).filter(Boolean).join("; ");
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      return pick(o.msg ?? o.message ?? o.detail ?? o.error ?? "");
    }
    return "";
  };
  return pick(body).replace(/\s+/g, " ").trim().slice(0, 300);
}

const money = (v: unknown): number => (typeof v === "string" && /^\d+(\.\d+)?$/.test(v) ? Number(v) : typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : NaN);

export function createFalProvider(cfg: FalConfig, fetchFn: typeof fetch = fetch): MediaProvider {
  const auth = { Authorization: `Key ${cfg.key}` };

  // URL dari jawaban penyedia hanya dipakai bila berada di antrean yang sama: kunci tidak boleh terkirim ke host lain.
  function queueUrl(raw: unknown): string {
    if (typeof raw !== "string" || !raw.startsWith(`${cfg.queue}/`) || !URL.canParse(raw)) throw new MediaError("Jawaban penyedia tidak dikenali (alamat antrean).");
    return raw;
  }

  async function call(url: string, init: RequestInit, timeout = API_TIMEOUT_MS): Promise<Response> {
    try {
      return await fetchFn(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeout) });
    } catch (e) {
      throw new MediaRetry("Penyedia AI media tidak bisa dihubungi.", { cause: e });
    }
  }

  async function json(r: Response): Promise<unknown> {
    try {
      return await r.json();
    } catch {
      return null;
    }
  }

  /** Jawaban bukan 2xx: 5xx dan 429 sementara, sisanya ditolak permanen dengan pesan penyedia. */
  async function refuse(r: Response, what: string): Promise<never> {
    const detail = detailOf(await json(r));
    if (r.status >= 500 || r.status === 429) throw new MediaRetry(`Penyedia AI media sedang bermasalah (${what} ${r.status}).`);
    if (r.status === 401) throw new MediaError("Kunci penyedia AI media ditolak. Super admin perlu memasang ulang kuncinya.");
    throw new MediaError(`Penyedia menolak permintaan (${what} ${r.status})${detail ? `: ${detail}` : "."}`);
  }

  /**
   * Harga daftar dari GET /v1/models/pricing untuk endpoint yang belum mendukung perkiraan. Gagal tertutup:
   * hanya satuan "image" (dikali num_images, bawaan 1) dalam USD. Satuan lain (megapiksel, detik, GPU)
   * tidak bisa dihitung dari masukan dengan pasti, jadi ditolak.
   */
  async function listPrice(endpoint: string, input: Record<string, unknown>): Promise<number> {
    const r = await call(`${cfg.api}/v1/models/pricing?endpoint_id=${encodeURIComponent(endpoint)}`, { headers: auth });
    if (!r.ok) await refuse(r, "harga");
    const b = (await json(r)) as { prices?: { endpoint_id?: unknown; unit_price?: unknown; unit?: unknown; currency?: unknown }[] } | null;
    const p = Array.isArray(b?.prices) ? b.prices.find((x) => x?.endpoint_id === endpoint) : undefined;
    const unit = money(p?.unit_price);
    const n = input.num_images ?? 1;
    if (!p || p.currency !== "USD" || p.unit !== "image" || !(unit > 0) || !Number.isInteger(n) || (n as number) < 1 || (n as number) > 4) {
      throw new MediaError("Harga permintaan ini tidak bisa dipastikan dari penyedia, jadi tidak dikirim.");
    }
    return unit * (n as number);
  }

  return {
    async estimate(endpoint, input) {
      const r = await call(`${cfg.api}/v1/models/pricing/estimate`, {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ items: [{ endpoint_id: endpoint, input }] }),
      });
      if (!r.ok) await refuse(r, "harga");
      const b = (await json(r)) as { currency?: unknown; status?: unknown; confidence?: unknown; cost_subtotal?: unknown; items?: { per_request?: { maximum?: unknown } | null; error?: { type?: unknown } | null }[] } | null;
      // Sebagian endpoint (mis. fal-ai/nano-banana-2 per 2026-12-14) belum mendukung perkiraan:
      // pakai harga daftar per gambar, hanya bila satuannya jelas.
      if (b?.items?.[0]?.error?.type === "not_supported") return listPrice(endpoint, input);
      // Gagal tertutup: harga yang tidak lengkap atau tidak terbaca berarti permintaan tidak dikirim.
      const total = money(b?.cost_subtotal);
      const max = money(b?.items?.[0]?.per_request?.maximum);
      if (!b || b.currency !== "USD" || b.status !== "complete" || b.confidence === "unavailable" || !(total > 0)) throw new MediaError("Harga permintaan ini tidak bisa dipastikan dari penyedia, jadi tidak dikirim.");
      return Number.isNaN(max) ? total : Math.max(total, max);
    },

    async submit(endpoint, input) {
      const r = await call(`${cfg.queue}/${endpoint}`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(input) });
      if (!r.ok) await refuse(r, "kirim");
      const b = (await json(r)) as Record<string, unknown> | null;
      const requestId = b?.request_id;
      if (typeof requestId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(requestId)) throw new MediaError("Jawaban penyedia tidak dikenali (nomor permintaan).");
      return { requestId, statusUrl: queueUrl(b?.status_url), responseUrl: queueUrl(b?.response_url), cancelUrl: queueUrl(b?.cancel_url) };
    },

    async status(statusUrl) {
      const r = await call(queueUrl(statusUrl), { headers: auth });
      // Kunci bermasalah bisa diperbaiki tanpa kehilangan job; permintaan yang tidak dikenal penyedia tidak akan pernah selesai.
      if (r.status === 401 || r.status === 403) throw new MediaRetry("Kunci penyedia AI media ditolak saat memeriksa status.");
      if (r.status === 404) return { state: "failed", error: "Permintaan tidak ditemukan lagi di penyedia." };
      if (!r.ok) await refuse(r, "status");
      const b = (await json(r)) as { status?: unknown; error?: unknown } | null;
      if (b?.status === "IN_QUEUE") return { state: "queued" };
      if (b?.status === "IN_PROGRESS") return { state: "running" };
      if (b?.status === "COMPLETED") return b.error ? { state: "failed", error: detailOf(b.error) || "Penyedia melaporkan kegagalan." } : { state: "done" };
      throw new MediaRetry("Status dari penyedia tidak dikenali.");
    },

    async result(responseUrl, kind) {
      const r = await call(queueUrl(responseUrl), { headers: auth });
      if (!r.ok) await refuse(r, "hasil");
      const b = (await json(r)) as { images?: { url?: unknown }[]; video?: { url?: unknown } } | null;
      const raw = kind === "image" ? b?.images?.[0]?.url : b?.video?.url;
      if (typeof raw !== "string" || !URL.canParse(raw)) throw new MediaError("Penyedia selesai tanpa mengembalikan berkas hasil.");
      const u = new URL(raw);
      if ((u.protocol !== "https:" && !(cfg.allowHttp && u.protocol === "http:")) || !cfg.mediaHost.test(cfg.allowHttp ? u.host : u.hostname)) throw new MediaError("Alamat berkas hasil dari penyedia tidak dikenali.");
      return u.toString();
    },

    async cancel(cancelUrl) {
      const r = await call(queueUrl(cancelUrl), { method: "PUT", headers: auth });
      if (r.status === 200) return true;
      if (r.status === 202 || r.status === 400 || r.status === 404) return false;
      return refuse(r, "batal");
    },

    async download(url, maxBytes) {
      // Tanpa header Authorization: host media bukan host API.
      const r = await call(url, {}, DOWNLOAD_TIMEOUT_MS);
      if (!r.ok) {
        await r.body?.cancel().catch(() => {});
        if (r.status >= 500 || r.status === 429) throw new MediaRetry(`Unduhan hasil gagal (${r.status}).`);
        throw new MediaError(`Berkas hasil tidak bisa diunduh dari penyedia (${r.status}).`);
      }
      const declared = Number(r.headers.get("content-length") ?? NaN);
      if (declared > maxBytes) {
        await r.body?.cancel().catch(() => {});
        throw new MediaError("Berkas hasil terlalu besar untuk disimpan.");
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
          size += chunk.byteLength;
          if (size > maxBytes) throw new MediaError("Berkas hasil terlalu besar untuk disimpan.");
          chunks.push(chunk);
        }
      } catch (e) {
        if (e instanceof MediaError) throw e;
        throw new MediaRetry("Unduhan hasil terputus.", { cause: e });
      }
      if (size === 0) throw new MediaError("Berkas hasil dari penyedia kosong.");
      const bytes = new Uint8Array(size);
      let at = 0;
      for (const c of chunks) { bytes.set(c, at); at += c.byteLength; }
      return { bytes, mime: (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() };
    },
  };
}

let cached: MediaProvider | null | undefined;

/** Penyedia dari env; null bila FAL_KEY belum diisi (halaman Generate menampilkan "belum aktif"). */
export function mediaProvider(): MediaProvider | null {
  if (cached === undefined) {
    const cfg = falConfigFromEnv();
    cached = cfg ? createFalProvider(cfg) : null;
  }
  return cached;
}

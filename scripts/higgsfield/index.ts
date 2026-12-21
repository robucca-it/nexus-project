// Contoh: buat video Seedance 2.5 (teks ke video) lewat SDK resmi Higgsfield.
// Jalankan dari akar repo:  node --experimental-strip-types scripts/higgsfield/index.ts
// Kredensial: HF_CREDENTIALS="KEY_ID:KEY_SECRET" di .env.local (diabaikan Git).
// Ini permintaan berbayar: tiap run memotong saldo API Higgsfield.
import { existsSync } from "node:fs";
import { config, higgsfield, HiggsfieldError, APIError, type V2Response } from "@higgsfield/client/v2";

const MODEL = "bytedance/seedance-2.5/text-to-video";
const INPUT = {
  prompt: "A cinematic scene at sunset",
  duration: 5,
  resolution: "720p",
  aspect_ratio: "16:9",
};
// Bawaan SDK 5 menit; video bisa lebih lama.
const MAX_WAIT_MS = 15 * 60_000;

function fail(msg: string): never {
  console.error(`GAGAL: ${msg}`);
  process.exit(1);
}

if (!process.env.HF_CREDENTIALS && existsSync(".env.local")) process.loadEnvFile(".env.local");
const credentials = process.env.HF_CREDENTIALS?.trim();
if (!credentials) fail("HF_CREDENTIALS belum diisi di .env.local (format KEY_ID:KEY_SECRET).");

config({ credentials, maxPollTime: MAX_WAIT_MS });

let result: V2Response;
try {
  console.log(`Mengirim ke ${MODEL} ...`);
  result = await higgsfield.subscribe(MODEL, { input: INPUT, withPolling: true });
} catch (err) {
  // Jangan cetak objek error mentah: error axios membawa header Authorization.
  if (err instanceof APIError) {
    const detail = err.responseData ? ` ${JSON.stringify(err.responseData).slice(0, 500)}` : "";
    fail(`${err.name} (HTTP ${err.statusCode ?? "?"}): ${err.message}${detail}`);
  }
  if (err instanceof HiggsfieldError) fail(`${err.name}: ${err.message}`);
  const e = err as { message?: string; response?: { status?: number } };
  fail(`${e.response?.status ? `HTTP ${e.response.status}: ` : ""}${e.message ?? "galat tak dikenal"}`);
}

// SDK berhenti menunggu pada completed, failed, atau nsfw; canceled diperiksa juga untuk jaga-jaga.
const status = result.status as string;
const id = result.request_id;
if (status === "nsfw") fail(`ditolak moderasi (request ${id}). Kredit dikembalikan.`);
if (status === "failed") fail(`generate gagal (request ${id}). Kredit dikembalikan.`);
if (status === "canceled") fail(`request ${id} dibatalkan.`);
if (status !== "completed") fail(`status tak terduga "${status}" (request ${id}).`);
const url = result.video?.url;
if (!url) fail(`status completed tapi tidak ada video.url (request ${id}).`);

console.log(`Selesai. request_id: ${id}`);
console.log(`Video: ${url}`);

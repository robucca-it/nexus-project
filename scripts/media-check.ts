// Uji kunci penyedia generate dengan konfigurasi yang sama seperti aplikasi. Tidak membuat gambar atau
// video, tidak ditagih, tidak menyentuh database, dan tidak mencetak kunci. Hanya penyedia yang kuncinya
// diisi yang diuji.
//   - Google Gemini (GEMINI_API_KEY): membaca data model Nano Banana 3 (GET models/<model>).
//   - Higgsfield (HF_CREDENTIALS): menanyakan status request acak yang pasti tidak ada. Kunci sah dijawab
//     404, kunci salah 401. Saldo tidak bisa diperiksa dengan cara ini: permintaan pertama yang ditolak
//     karena saldo akan menampilkan pesannya di halaman Generate.
//   - Tripo (TRIPO_API_KEY): membaca saldo akun (GET account/balance, gratis). Saldo ikut dicetak.
//
//   Lokal : node --env-file=.env.local --experimental-strip-types scripts/media-check.ts
//   Server: dijalankan oleh deploy/setup-media.sh, atau manual dari /opt/narta/app:
//           runuser -u narta -- node --env-file=/etc/narta.env --experimental-strip-types scripts/media-check.ts
import { randomUUID } from "node:crypto";
import { OFFERED_MODELS } from "../lib/media.ts";
import { geminiConfigFromEnv } from "../lib/mediaProvider.ts";
import { higgsfieldConfigFromEnv } from "../lib/higgsfield.ts";
import { tripoConfigFromEnv } from "../lib/tripo.ts";

const gemini = geminiConfigFromEnv();
const hf = higgsfieldConfigFromEnv();
const tripo = tripoConfigFromEnv();
if (process.env.GEMINI_API_KEY?.trim() && !gemini) console.log("GAGAL  GEMINI_API_KEY berisi karakter yang tidak sah.");
if (process.env.HF_CREDENTIALS?.trim() && !hf) console.log("GAGAL  HF_CREDENTIALS harus berformat KEY_ID:KEY_SECRET.");
if (process.env.TRIPO_API_KEY?.trim() && !tripo) console.log("GAGAL  TRIPO_API_KEY berisi karakter yang tidak sah.");
if (!gemini && !hf && !tripo) {
  console.error("Belum ada kunci yang sah: isi GEMINI_API_KEY, HF_CREDENTIALS, dan/atau TRIPO_API_KEY.");
  process.exit(1);
}
let failed = 0;
const say = (ok: boolean, what: string, msg: string) => {
  if (!ok) failed++;
  console.log(`${ok ? "OK   " : "GAGAL"}  ${what}: ${msg}`);
};

if (gemini) {
  for (const model of new Set(OFFERED_MODELS.filter((m) => m.endpoint.startsWith("gemini-")).map((m) => m.endpoint))) {
    try {
      const r = await fetch(`${gemini.api}/v1beta/models/${model}`, { headers: { "x-goog-api-key": gemini.key }, redirect: "error", signal: AbortSignal.timeout(20_000) });
      const b = (await r.json().catch(() => null)) as { name?: unknown; error?: { message?: unknown } } | null;
      const msg = typeof b?.error?.message === "string" ? b.error.message.replace(/\s+/g, " ").slice(0, 200) : "";
      say(r.ok && typeof b?.name === "string", `Gemini ${model}`, r.ok ? "model tersedia untuk kunci ini" : `HTTP ${r.status}${msg ? ` ${msg}` : ""}`);
    } catch (e) {
      say(false, `Gemini ${model}`, e instanceof Error ? e.message : String(e));
    }
  }
}

if (hf) {
  try {
    const r = await fetch(`${hf.api}/requests/${randomUUID()}/status`, { headers: { Authorization: hf.auth }, redirect: "error", signal: AbortSignal.timeout(20_000) });
    await r.body?.cancel().catch(() => {});
    if (r.status === 404) say(true, "Higgsfield", "kunci diterima");
    else if (r.status === 401 || r.status === 403) say(false, "Higgsfield", `kunci ditolak (HTTP ${r.status})`);
    else say(false, "Higgsfield", `jawaban tak terduga HTTP ${r.status}`);
  } catch (e) {
    say(false, "Higgsfield", e instanceof Error ? e.message : String(e));
  }
}

if (tripo) {
  try {
    const r = await fetch(`${tripo.api}/account/balance`, { headers: { Authorization: tripo.auth }, redirect: "error", signal: AbortSignal.timeout(20_000) });
    const b = (await r.json().catch(() => null)) as { code?: unknown; message?: unknown; data?: { balance_amount?: unknown; currency?: unknown } } | null;
    const amount = b?.data?.balance_amount;
    if (r.ok && b?.code === 0) say(true, "Tripo", `kunci diterima${typeof amount === "string" || typeof amount === "number" ? `, saldo ${amount} ${typeof b.data?.currency === "string" ? b.data.currency : ""}`.trimEnd() : ""}`);
    else if (r.status === 401 || r.status === 403) say(false, "Tripo", `kunci ditolak (HTTP ${r.status})`);
    else say(false, "Tripo", `jawaban tak terduga HTTP ${r.status}${typeof b?.code === "number" ? ` kode ${b.code}` : ""}`);
  } catch (e) {
    say(false, "Tripo", e instanceof Error ? e.message : String(e));
  }
}

if (failed) {
  console.error("\nKunci belum bisa dipakai. Periksa kunci di Google AI Studio, konsol API Higgsfield, atau platform Tripo.");
  process.exit(1);
}
console.log("\nKunci siap. Gemini butuh billing aktif; Higgsfield dan Tripo butuh saldo API (prabayar).");

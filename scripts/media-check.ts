// Uji kunci Google Gemini (GEMINI_API_KEY) dengan konfigurasi yang sama seperti aplikasi: membaca data
// model Nano Banana 3 (GET models/<model>). Tidak membuat gambar, tidak ditagih, tidak menyentuh
// database, dan tidak mencetak kunci. Billing tidak bisa diperiksa dengan cara ini: gambar pertama
// yang ditolak karena billing akan menampilkan pesan Google di halaman Generate.
//
//   Lokal : node --env-file=.env.local --experimental-strip-types scripts/media-check.ts
//   Server: dijalankan oleh deploy/setup-media.sh, atau manual dari /opt/narta/app:
//           runuser -u narta -- node --env-file=/etc/narta.env --experimental-strip-types scripts/media-check.ts
import { OFFERED_MODELS } from "../lib/media.ts";
import { geminiConfigFromEnv } from "../lib/mediaProvider.ts";

const cfg = geminiConfigFromEnv();
if (!cfg) {
  console.error("GEMINI_API_KEY belum diisi atau berisi karakter yang tidak sah.");
  process.exit(1);
}
let failed = 0;
for (const model of new Set(OFFERED_MODELS.map((m) => m.endpoint))) {
  try {
    const r = await fetch(`${cfg.api}/v1beta/models/${model}`, { headers: { "x-goog-api-key": cfg.key }, redirect: "error", signal: AbortSignal.timeout(20_000) });
    const b = (await r.json().catch(() => null)) as { name?: unknown; error?: { message?: unknown } } | null;
    if (r.ok && typeof b?.name === "string") {
      console.log(`OK     ${model}: model tersedia untuk kunci ini`);
    } else {
      failed++;
      const msg = typeof b?.error?.message === "string" ? b.error.message.replace(/\s+/g, " ").slice(0, 200) : "";
      console.log(`GAGAL  ${model}: HTTP ${r.status}${msg ? ` ${msg}` : ""}`);
    }
  } catch (e) {
    failed++;
    console.log(`GAGAL  ${model}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
if (failed) {
  console.error("\nKunci belum bisa dipakai. Periksa kunci di Google AI Studio.");
  process.exit(1);
}
console.log("\nKunci siap. Pastikan billing aktif di Google AI Studio: Nano Banana 3 tidak punya kuota gratis.");

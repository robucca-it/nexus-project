// Uji kunci penyedia generate (fal.ai) dengan konfigurasi FAL_KEY yang sama seperti aplikasi:
// menanyakan perkiraan harga untuk setiap jenis hasil yang ditawarkan. Menanyakan harga tidak
// ditagih, tidak membuat gambar atau video, tidak menyentuh database, dan tidak mencetak kunci.
//
//   Lokal : node --env-file=.env.local --experimental-strip-types scripts/media-check.ts
//   Server: dijalankan oleh deploy/setup-media.sh, atau manual dari /opt/narta/app:
//           runuser -u narta -- node --env-file=/etc/narta.env --experimental-strip-types scripts/media-check.ts
import { estimateFor, inputFor, OFFERED_MODELS } from "../lib/media.ts";
import { createFalProvider, falConfigFromEnv } from "../lib/mediaProvider.ts";

const cfg = falConfigFromEnv();
if (!cfg) {
  console.error("FAL_KEY belum diisi atau berisi karakter yang tidak sah.");
  process.exit(1);
}
const provider = createFalProvider(cfg);
let ok = 0;
for (const m of OFFERED_MODELS) {
  // Gambar acuan contoh hanya untuk membentuk permintaan harga; tidak ada yang diproses.
  const input = inputFor(m, "uji harga", { ratio: m.ratios?.[0], duration: m.durations?.[0] }, m.source ? "https://example.com/acuan.png" : null);
  try {
    const usd = await estimateFor(provider, m, input);
    ok++;
    console.log(`OK     ${m.label}: perkiraan US$ ${usd.toFixed(4)} per permintaan`);
  } catch (e) {
    console.log(`GAGAL  ${m.label}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
if (ok === 0) {
  console.error("\nTidak ada jenis hasil yang bisa ditanyakan harganya. Periksa kunci dan saldo akun penyedia.");
  process.exit(1);
}
if (ok < OFFERED_MODELS.length) console.log("\nSebagian jenis gagal ditanyakan harganya: jenis itu akan menolak permintaan di aplikasi sampai diperbaiki.");
else console.log("\nSemua jenis hasil siap dipakai.");

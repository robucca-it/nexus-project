// Uji sambungan ke object storage dengan konfigurasi S3_* yang sama seperti aplikasi:
// unggah berkas kecil lewat URL bertanda tangan, baca ukurannya, unduh, pastikan URL yang sama
// tidak bisa menimpa atau mengganti jenis berkas, hapus, lalu cek CORS bucket untuk alamat situs.
// Tidak menyentuh database dan tidak mencetak rahasia.
//
//   Lokal : node --env-file=.env.local --experimental-strip-types scripts/storage-check.ts http://localhost:3000
//   Server: dijalankan oleh deploy/setup-storage.sh, atau manual dari /opt/narta/app:
//           runuser -u narta -- node --env-file=/etc/narta.env --experimental-strip-types scripts/storage-check.ts https://office.studionarta.com
import { pick } from "../lib/i18n.ts";
import { randomBytes } from "node:crypto";
import { createStore, storeConfigFromEnv } from "../lib/storage.ts";

const origin = process.argv[2];
const cfg = storeConfigFromEnv();
if (!cfg) {
  console.error("S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, atau S3_SECRET_ACCESS_KEY belum diisi atau tidak valid.");
  process.exit(1);
}
console.log(`Endpoint ${cfg.endpoint}, bucket ${cfg.bucket}, region ${cfg.region}`);

const store = createStore(cfg);
const key = `cek/${randomBytes(16).toString("hex")}`;
const body = Buffer.from("cek penyimpanan narta");
let failed = 0;

async function step(label: string, fn: () => Promise<string | void>) {
  try {
    const note = await fn();
    console.log(`OK     ${label}${note ? ` (${note})` : ""}`);
  } catch (e) {
    failed++;
    console.log(`GAGAL  ${label}: ${e instanceof Error ? pick(e.message, "id") : String(e)}`);
  }
}
const expectStatus = (res: Response, ...ok: number[]) => {
  if (!ok.includes(res.status)) throw new Error(`status ${res.status}, seharusnya ${ok.join(" atau ")}`);
};

const put = await store.presignPut(key, { mime: "text/plain", filename: "cek penyimpanan.txt" });
const send = (headers: Record<string, string>) => fetch(put.url, { method: "PUT", headers, body, signal: AbortSignal.timeout(20_000) });

// Sebelum objeknya ada, supaya jawabannya murni soal tanda tangan (bukan soal "sudah ada").
await step("Jenis berkas lain ditolak", async () => {
  const res = await send({ ...put.headers, "content-type": "text/html" });
  if (res.ok) await store.remove(key);
  expectStatus(res, 403);
});
await step("Unggah lewat URL bertanda tangan", async () => expectStatus(await send(put.headers), 200, 201));
await step("Baca ukuran objek", async () => {
  const head = await store.head(key);
  if (head?.size !== body.length) throw new Error(`ukuran ${head?.size ?? "tidak ada"}, seharusnya ${body.length}`);
});
await step("Unduh lewat URL bertanda tangan", async () => {
  const res = await fetch(await store.presignGet(key), { signal: AbortSignal.timeout(20_000) });
  expectStatus(res, 200);
  if (!Buffer.from(await res.arrayBuffer()).equals(body)) throw new Error("isi berbeda dari yang diunggah");
  if (!/^attachment/.test(res.headers.get("content-disposition") ?? "")) throw new Error("header Content-Disposition tidak tersimpan");
});
await step("URL yang sama tidak bisa menimpa berkas", async () => expectStatus(await send(put.headers), 412));
await step("Hapus objek", async () => {
  await store.remove(key);
  if (await store.head(key)) throw new Error("objek masih ada setelah dihapus");
});

if (origin) {
  await step(`CORS mengizinkan unggah dari ${origin}`, async () => {
    const target = new URL(put.url);
    target.search = "";
    const wanted = Object.keys(put.headers);
    const res = await fetch(target, {
      method: "OPTIONS",
      headers: { Origin: origin, "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": wanted.join(",") },
      signal: AbortSignal.timeout(20_000),
    });
    const allowOrigin = res.headers.get("access-control-allow-origin");
    const allowMethods = (res.headers.get("access-control-allow-methods") ?? "").toUpperCase();
    const allowHeaders = (res.headers.get("access-control-allow-headers") ?? "").toLowerCase();
    if (allowOrigin !== origin && allowOrigin !== "*") throw new Error(`asal ini belum diizinkan (status ${res.status}). Tambahkan ke AllowedOrigins`);
    if (!allowMethods.includes("PUT")) throw new Error("AllowedMethods belum memuat PUT");
    const missing = allowHeaders.includes("*") ? [] : wanted.filter((h) => !allowHeaders.includes(h));
    if (missing.length) throw new Error(`AllowedHeaders belum memuat: ${missing.join(", ")}`);
  });
} else {
  console.log("LEWAT  Cek CORS (beri alamat situs sebagai argumen, mis. https://office.studionarta.com)");
}

console.log(failed ? `\n${failed} langkah gagal.` : "\nPenyimpanan siap dipakai.");
process.exit(failed ? 1 : 0);

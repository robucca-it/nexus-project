// Kirim berkas besar dari disk ke Files API tanpa memuatnya ke memori. fetch bawaan Node menampung seluruh
// isi kiriman saat jaringan lebih lambat dari disk (terukur sekitar 600 MB untuk berkas 500 MB, sedangkan server
// hanya punya 1 GB), jadi untuk panggilan ini SDK memakai diskFetch yang menunggu soket kosong dulu.
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/** Isi multipart berisi satu PDF dari disk. Nama aslinya tidak ikut dikirim; AI menerimanya sebagai teks di permintaan. */
export function pdfForm(path: string, size: number, fields: Record<string, string>): { body: ReadableStream<Uint8Array>; headers: Record<string, string> } {
  const mark = `narta-${randomBytes(16).toString("hex")}`;
  const head = Buffer.from(
    Object.entries(fields).map(([k, v]) => `--${mark}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join("") +
      `--${mark}\r\nContent-Disposition: form-data; name="file"; filename="dokumen.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${mark}--\r\n`);
  async function* parts() {
    yield head;
    yield* createReadStream(path);
    yield tail;
  }
  return {
    body: Readable.toWeb(Readable.from(parts(), { objectMode: false })) as ReadableStream<Uint8Array>,
    headers: { "content-type": `multipart/form-data; boundary=${mark}`, "content-length": String(head.length + size + tail.length) },
  };
}

/** fetch untuk satu kiriman berisi aliran. Jawabannya kecil (JSON), jadi dibaca utuh. */
export const diskFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const headers = Object.fromEntries(new Headers(init?.headers));
  const req = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, { method: init?.method ?? "GET", headers, signal: init?.signal ?? undefined });
  const answered = new Promise<Response>((resolve, reject) => {
    req.on("error", reject);
    req.on("response", (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("error", reject);
      res.on("end", () => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) h.set(k, Array.isArray(v) ? v.join(", ") : v);
        resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 500, headers: h }));
      });
    });
  });
  if (init?.body instanceof ReadableStream) {
    // Server yang menolak sebelum isi habis (mis. 413) menutup soket: jawabannya yang dipakai, bukan galat kirimnya.
    pipeline(Readable.fromWeb(init.body as import("node:stream/web").ReadableStream), req).catch(() => {});
  } else req.end();
  return answered;
};

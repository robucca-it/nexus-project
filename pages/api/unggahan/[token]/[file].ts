import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import type { NextApiRequest, NextApiResponse } from "next";
import { db } from "@/lib/db";
import { sharedMedia } from "@/lib/socialSchedule";
import { objectStore } from "@/lib/storage";

// Visual unggahan terjadwal untuk diambil Repliz dan platformnya (tanpa login). Tokennya acak dan hanya berlaku
// selama Repliz memegang jadwalnya (lib/socialSchedule.ts). Isinya dialirkan lewat server, bukan dialihkan ke URL
// bertanda tangan, karena platform bisa memeriksa dengan HEAD, melihat ekstensi berkas, dan menolak pengalihan.
//
// Sengaja di pages/api, satu-satunya di app ini: route handler di app/ selalu membuang Content-Length
// (next/dist/server/send-response.js), sedangkan pengambil media bisa menolak berkas yang ukurannya tidak diketahui.
export const config = { api: { responseLimit: false, bodyParser: false } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex");
  if (req.method !== "GET" && req.method !== "HEAD") return res.setHeader("Allow", "GET, HEAD").status(405).end();
  const store = objectStore();
  const f = store && sharedMedia(db(), String(req.query.token), String(req.query.file));
  if (!f) return res.status(404).end();
  try {
    if (req.method === "HEAD") {
      const o = await store.head(f.key);
      if (!o) return res.status(404).end();
      res.setHeader("Content-Length", o.size);
    }
    res.setHeader("Content-Type", f.mime);
    res.setHeader("Accept-Ranges", "bytes");
    if (req.method === "HEAD") return res.status(200).end();
    const gone = new AbortController();
    res.once("close", () => gone.abort());
    const r = await fetch(await store.presignGet(f.key), { headers: req.headers.range ? { range: req.headers.range } : {}, cache: "no-store", signal: gone.signal });
    if (!r.ok || !r.body) {
      await r.body?.cancel();
      return res.status(r.status === 404 || r.status === 416 ? r.status : 502).end();
    }
    for (const h of ["content-length", "content-range", "etag"]) if (r.headers.has(h)) res.setHeader(h, r.headers.get(h)!);
    res.status(r.status);
    await pipeline(Readable.fromWeb(r.body as ReadableStream), res);
  } catch (e) {
    // Pengambil yang memutus sambungan di tengah jalan bukan gangguan.
    if (res.destroyed) return;
    console.error("[unggahan]", e);
    if (res.headersSent) res.destroy();
    else res.status(502).end();
  }
}

import { after } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { openRoom } from "@/lib/teamChat";
import { beginImage, sweepUnsentImages } from "@/lib/teamImages";
import { objectStore, StoreError } from "@/lib/storage";
import { m } from "@/lib/i18n";

// POST { r, name, mime, size, width, height, thumb } -> { id, put, thumbPut }: URL unggah untuk satu gambar chat.
// Isi gambar tidak lewat server ini; pengirimannya lewat POST /chat/pesan dengan id gambarnya.
const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
const num = z.number().nullable().optional();
const Input = z.object({ r: z.string().max(20), name: z.string().max(1000), mime: z.string().max(200), size: z.number(), width: num, height: num, thumb: z.boolean() });

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return fail(401, m("Sesi Anda telah berakhir. Muat ulang halaman, lalu masuk kembali.", "Your session has expired. Reload the page and sign in again."));
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return fail(403, m("Permintaan ditolak.", "Request denied."));
  const input = Input.safeParse(await req.json().catch(() => null));
  if (!input.success) return fail(400, m("Permintaan tidak valid.", "Invalid request."));
  const { r, ...image } = input.data;
  const conn = db();
  const room = openRoom(conn, user, r);
  if (!room) return fail(404, m("Percakapan tidak ditemukan.", "Conversation not found."));
  const store = objectStore();
  if (!store) return fail(503, m("Penyimpanan belum aktif.", "Storage is not enabled."));
  after(() => sweepUnsentImages(conn, store).catch((e) => console.error("[chat] sapuan gagal:", e)));
  try {
    const b = await beginImage(conn, store, { ...image, room, userId: user.id });
    if (!b.ok) return fail(400, b.error);
    return Response.json({ id: b.id, put: b.put, thumbPut: b.thumbPut }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[chat]", e);
    return fail(502, m("Penyimpanan tidak dapat dihubungi. Coba lagi nanti.", "Storage is unavailable. Try again later."));
  }
}

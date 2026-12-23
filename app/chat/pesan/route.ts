import { after } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { notifyChat, setHere } from "@/lib/push";
import { markRead, openRoom, roomMessages, sendTeamMessage, teamMessage, unreadByRoom } from "@/lib/teamChat";
import { checkImages } from "@/lib/teamImages";
import { objectStore, StoreError } from "@/lib/storage";
import { m } from "@/lib/i18n";

// GET  ?r=<ruang>&after=<id>[&seen=1] -> { messages, unread }  pesan baru sejak id itu + jumlah belum dibaca per ruang.
//      seen=1: ruangnya sedang tampil di layar, jadi semuanya ditandai sudah dibaca. Tab di latar belakang tidak mengirimnya.
//      here=1: orangnya juga sedang aktif di ruang itu, jadi HP-nya tidak perlu berbunyi.
// POST { r, text, images }            -> { message }           kirim pesan; images = id dari POST /chat/gambar
const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return fail(401, m("Sesi Anda telah berakhir. Muat ulang halaman, lalu masuk kembali.", "Your session has expired. Reload the page and sign in again."));
  const url = new URL(req.url);
  const conn = db();
  const room = openRoom(user, url.searchParams.get("r"));
  if (!room) return fail(404, m("Percakapan tidak ditemukan.", "Conversation not found."));
  const since = Number(url.searchParams.get("after"));
  if (!Number.isSafeInteger(since) || since < 0) return fail(400, m("Permintaan tidak valid.", "Invalid request."));
  const messages = roomMessages(conn, user.id, room, since);
  if (url.searchParams.has("seen")) markRead(conn, user.id, room.key, messages.at(-1)?.id ?? since);
  if (url.searchParams.has("here")) setHere(user.id, room.key);
  return Response.json({ messages, unread: unreadByRoom(conn, user) }, { headers: { "Cache-Control": "no-store" } });
}

const Input = z.object({ r: z.string().max(20), text: z.string().max(20_000), images: z.array(z.number().int().positive()).max(100).default([]) });

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return fail(401, m("Sesi Anda telah berakhir. Muat ulang halaman, lalu masuk kembali.", "Your session has expired. Reload the page and sign in again."));
  // Cookie sesi SameSite=Lax sudah tidak ikut pada POST lintas situs; ini pagar kedua.
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return fail(403, m("Permintaan ditolak.", "Request denied."));
  const input = Input.safeParse(await req.json().catch(() => null));
  if (!input.success) return fail(400, m("Pesan tidak valid.", "Invalid message."));
  const conn = db();
  const room = openRoom(user, input.data.r);
  if (!room) return fail(404, m("Percakapan tidak ditemukan.", "Conversation not found."));
  const { text, images } = input.data;
  if (images.length > 0) {
    const store = objectStore();
    if (!store) return fail(503, m("Penyimpanan belum aktif.", "Storage is not enabled."));
    try {
      const c = await checkImages(conn, store, user.id, room, images);
      if (!c.ok) return fail(400, c.error);
      if (c.sentAs !== null) return Response.json({ message: teamMessage(conn, user.id, room, c.sentAs) }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      if (!(e instanceof StoreError)) throw e;
      console.error("[chat]", e);
      return fail(502, m("Penyimpanan tidak dapat dihubungi. Coba lagi nanti.", "Storage is unavailable. Try again later."));
    }
  }
  const r = sendTeamMessage(conn, user.id, room, text, images);
  if (!r.ok) return fail(400, r.error);
  after(() => notifyChat(conn, room, r.message)); // setelah jawaban terkirim: pengirim tidak menunggu layanan notifikasi
  return Response.json({ message: r.message }, { headers: { "Cache-Control": "no-store" } });
}

import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { markRead, openRoom, roomMessages, sendTeamMessage } from "@/lib/teamChat";
import { m } from "@/lib/i18n";

// GET  ?r=<ruang>&after=<id>  -> { messages }  pesan baru sejak id itu; sekaligus menandai sudah dibaca
// POST { r, text }            -> { message }   kirim pesan
const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return fail(401, m("Sesi Anda telah berakhir. Muat ulang halaman, lalu masuk kembali.", "Your session has expired. Reload the page and sign in again."));
  const url = new URL(req.url);
  const conn = db();
  const room = openRoom(conn, user, url.searchParams.get("r"));
  if (!room) return fail(404, m("Percakapan tidak ditemukan.", "Conversation not found."));
  const after = Number(url.searchParams.get("after"));
  if (!Number.isSafeInteger(after) || after < 0) return fail(400, m("Permintaan tidak valid.", "Invalid request."));
  const messages = roomMessages(conn, user.id, room, after);
  if (messages.length) markRead(conn, user.id, room.key, messages[messages.length - 1].id);
  return Response.json({ messages }, { headers: { "Cache-Control": "no-store" } });
}

const Input = z.object({ r: z.string().max(20), text: z.string().max(20_000) });

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return fail(401, m("Sesi Anda telah berakhir. Muat ulang halaman, lalu masuk kembali.", "Your session has expired. Reload the page and sign in again."));
  // Cookie sesi SameSite=Lax sudah tidak ikut pada POST lintas situs; ini pagar kedua.
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return fail(403, m("Permintaan ditolak.", "Request denied."));
  const input = Input.safeParse(await req.json().catch(() => null));
  if (!input.success) return fail(400, m("Pesan tidak valid.", "Invalid message."));
  const conn = db();
  const room = openRoom(conn, user, input.data.r);
  if (!room) return fail(404, m("Percakapan tidak ditemukan.", "Conversation not found."));
  const r = sendTeamMessage(conn, user.id, room, input.data.text);
  if (!r.ok) return fail(400, r.error);
  return Response.json({ message: r.message }, { headers: { "Cache-Control": "no-store" } });
}

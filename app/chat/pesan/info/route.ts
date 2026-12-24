import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { m } from "@/lib/i18n";
import { messageReaders } from "@/lib/teamChat";

// GET ?id=<pesan> -> { read, unread }: siapa yang sudah dan belum membaca pesan milik orang ini.
export async function GET(req: Request) {
  const headers = { "Cache-Control": "no-store" };
  const user = await currentUser();
  if (!user) return Response.json({ error: m("Sesi Anda telah berakhir. Muat ulang halaman, lalu masuk kembali.", "Your session has expired. Reload the page and sign in again.") }, { status: 401, headers });
  const id = Number(new URL(req.url).searchParams.get("id"));
  const r = Number.isSafeInteger(id) ? messageReaders(db(), user, id) : null;
  if (!r) return Response.json({ error: m("Pesan tidak ditemukan.", "Message not found.") }, { status: 404, headers });
  return Response.json(r, { headers });
}

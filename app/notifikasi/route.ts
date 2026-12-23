import { cookies } from "next/headers";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { dropPush, isPushEndpoint, PUSH_COOKIE, savePush, sendPush } from "@/lib/push";
import { unreadByRoom } from "@/lib/teamChat";
import { getLang, getT } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

// POST   { endpoint, keys, hello } -> 204  daftarkan perangkat ini; hello = kirim satu notifikasi percobaan
// DELETE                           -> 204  hentikan notifikasi di perangkat ini (dikenali dari cookie)
const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
const expired = m("Sesi Anda telah berakhir. Muat ulang halaman, lalu masuk kembali.", "Your session has expired. Reload the page and sign in again.");
const foreign = (req: Request) => (req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin";

const b64 = (bytes: number) => z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/).refine((v) => Buffer.from(v, "base64url").length === bytes);
const Input = z.object({
  endpoint: z.string().max(2000).refine(isPushEndpoint),
  keys: z.object({ p256dh: b64(65), auth: b64(16) }), // ukuran tetap menurut RFC 8291
  hello: z.boolean().default(false),
});

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return fail(401, expired);
  if (foreign(req)) return fail(403, m("Permintaan ditolak.", "Request denied."));
  const input = Input.safeParse(await req.json().catch(() => null));
  if (!input.success) return fail(400, m("Browser ini belum didukung untuk notifikasi.", "This browser is not supported for notifications."));
  const conn = db();
  const device = { endpoint: input.data.endpoint, ...input.data.keys };
  const id = savePush(conn, user.id, device, await getLang());
  if (input.data.hello) {
    const t = await getT();
    const unread = Object.values(unreadByRoom(conn, user)).reduce((a, n) => a + n, 0);
    try {
      const sent = await sendPush(conn, device, { id: "aktif", room: null, url: "/chat", unread, title: t("Notifikasi chat aktif", "Chat notifications are on"), body: t("Pesan baru dari tim akan muncul di sini.", "New messages from your team will appear here.") });
      if (sent === "gone") throw new Error("langganan sudah dicabut");
    } catch (e) {
      console.error("[push]", e);
      dropPush(conn, user.id, id);
      return fail(502, m("Layanan notifikasi tidak dapat dihubungi. Coba lagi nanti.", "The notification service could not be reached. Try again later."));
    }
  }
  (await cookies()).set(PUSH_COOKIE, id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 400 * 24 * 3600 });
  return new Response(null, { status: 204 });
}

export async function DELETE(req: Request) {
  const user = await currentUser();
  if (!user) return fail(401, expired);
  if (foreign(req)) return fail(403, m("Permintaan ditolak.", "Request denied."));
  const jar = await cookies();
  const id = jar.get(PUSH_COOKIE)?.value;
  if (id) dropPush(db(), user.id, id);
  jar.delete(PUSH_COOKIE);
  return new Response(null, { status: 204 });
}

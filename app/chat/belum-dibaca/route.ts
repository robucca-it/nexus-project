import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { unreadByRoom } from "@/lib/teamChat";

// GET -> { unread }: jumlah pesan belum dibaca per ruang, untuk angka di menu (lib/ui/ChatUnread.tsx).
export async function GET() {
  const user = await currentUser();
  if (!user) return new Response(null, { status: 401 });
  return Response.json({ unread: unreadByRoom(db(), user) }, { headers: { "Cache-Control": "no-store" } });
}

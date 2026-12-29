import { currentUser } from "@/lib/auth";
import { getReport } from "@/lib/clientReport";
import { db } from "@/lib/db";
import { reportThumb } from "@/lib/reportThumb";

// Gambar konten terbaik di laporan; aksesnya sama dengan laporannya.
export async function GET(_req: Request, ctx: { params: Promise<{ id: string; post: string }> }) {
  const user = await currentUser();
  if (!user) return new Response(null, { status: 401 });
  const { id, post } = await ctx.params;
  const r = /^\d+$/.test(id) && /^\d+$/.test(post) ? getReport(db(), user, Number(id)) : null;
  const image = r && (await reportThumb(db(), r, Number(post)));
  if (!image) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(image), {
    headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'" },
  });
}

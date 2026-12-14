import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getAvatar } from "@/lib/avatars";

// Foto profil hanya untuk yang sudah masuk. URL memuat ?v=versi, jadi boleh di-cache lama.
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return new Response(null, { status: 401 });
  const id = Number((await ctx.params).id);
  const a = Number.isInteger(id) && id > 0 ? getAvatar(db(), id) : undefined;
  if (!a) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(a.data), {
    headers: {
      "Content-Type": a.mime,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}

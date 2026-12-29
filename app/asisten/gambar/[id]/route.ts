import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getSketch } from "@/lib/sketch";
import { sketchName, sketchPng } from "@/lib/sketchPng";
import { contentDisposition } from "@/lib/storage";
import { getT } from "@/lib/i18nServer";

// Gambar 2D buatan Sora sebagai PNG. Aksesnya mengikuti percakapan tempat gambar itu dibuat (lib/sketch.ts).
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response(null, { status: 302, headers: { Location: "/login" } });
  const t = await getT();
  const spec = getSketch(db(), user, Number((await ctx.params).id));
  if (!spec) return new Response(t("Gambar tidak ditemukan.", "Drawing not found."), { status: 404 });
  return new Response(new Uint8Array(await sketchPng(spec, t.lang)), {
    headers: { "Content-Type": "image/png", "Content-Disposition": contentDisposition(sketchName(spec), "attachment"), "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" },
  });
}

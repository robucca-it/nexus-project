import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getT } from "@/lib/i18nServer";
import { reportFile } from "@/lib/pdfFile";
import { pdfResponse } from "@/lib/pdfResponse";

// PDF laporan klien untuk tim. Laporan divisi lain dijawab sama dengan laporan yang tidak ada.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response(null, { status: 302, headers: { Location: "/login" } });
  const f = await reportFile(db(), user, Number((await ctx.params).id));
  if (!f) return new Response((await getT())("Laporan tidak ditemukan.", "Report not found."), { status: 404 });
  return pdfResponse(req, f);
}

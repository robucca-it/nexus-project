import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { docFile } from "@/lib/pdfFile";
import { pdfResponse } from "@/lib/pdfResponse";
import { getT } from "@/lib/i18nServer";

// PDF dokumen buatan Sora. Aksesnya mengikuti percakapan tempat dokumen itu dibuat (lib/pdfDocs.ts).
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response(null, { status: 302, headers: { Location: "/login" } });
  const f = await docFile(db(), user, Number((await ctx.params).id));
  if (!f) return new Response((await getT())("PDF tidak ditemukan.", "PDF not found."), { status: 404 });
  return pdfResponse(req, f);
}

import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { invoiceFile } from "@/lib/pdfFile";
import { pdfResponse } from "@/lib/pdfResponse";
import { getT } from "@/lib/i18nServer";

// PDF satu invoice untuk tim. Invoice divisi lain dijawab sama dengan invoice yang tidak ada.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response(null, { status: 302, headers: { Location: "/login" } });
  const f = await invoiceFile(db(), user, Number((await ctx.params).id));
  if (!f) return new Response((await getT())("Invoice tidak ditemukan.", "Invoice not found."), { status: 404 });
  return pdfResponse(req, f);
}

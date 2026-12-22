import { currentUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { getInvoice, getProfile } from "@/lib/invoices";
import { invoicePdf } from "@/lib/pdfRender";
import { loadPhotos } from "@/lib/pdfPhotos";
import { pdfResponse } from "@/lib/pdfResponse";
import { objectStore } from "@/lib/storage";
import { getT } from "@/lib/i18nServer";

// PDF satu invoice untuk tim. Invoice divisi lain dijawab sama dengan invoice yang tidak ada.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response(null, { status: 302, headers: { Location: "/login" } });
  const conn = db();
  const inv = getInvoice(conn, Number((await ctx.params).id));
  if (!inv || !canAccess(user, inv.agency)) return new Response((await getT())("Invoice tidak ditemukan.", "Invoice not found."), { status: 404 });
  const photos = await loadPhotos(conn, objectStore(), inv.photos);
  return pdfResponse(req, await invoicePdf(inv, getProfile(conn, inv.agency), photos), inv.code);
}

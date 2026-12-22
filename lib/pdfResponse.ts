import type { PdfFile } from "./pdfFile.ts";
import { contentDisposition } from "./storage.ts";

/** Kirim PDF: dibuka di tab browser, atau diunduh bila alamatnya memuat ?unduh. */
export function pdfResponse(req: Request, f: PdfFile): Response {
  return new Response(new Uint8Array(f.body), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": contentDisposition(f.name, new URL(req.url).searchParams.has("unduh") ? "attachment" : "inline"),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}

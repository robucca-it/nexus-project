import { contentDisposition } from "./storage.ts";

/** Kirim PDF: dibuka di tab browser, atau diunduh bila alamatnya memuat ?unduh. */
export function pdfResponse(req: Request, body: Buffer, name: string): Response {
  const file = `${name.replace(/[/\\:*?"<>|\s]+/g, " ").trim().slice(0, 120)}.pdf`;
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": contentDisposition(file, new URL(req.url).searchParams.has("unduh") ? "attachment" : "inline"),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}

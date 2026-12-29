// Berkas PDF jadi (isi dan nama), dipakai rute unduh dan balasan WhatsApp. Aksesnya diperiksa di sini.
import type { DB } from "./db.ts";
import { canAccess } from "./access.ts";
import { AGENCIES, type Agency } from "./config.ts";
import { hideCodes } from "./projectNames.ts";
import { getInvoice, getProfile } from "./invoices.ts";
import { getPdf, type PdfRow } from "./pdfDocs.ts";
import { getReport, reportTitle } from "./clientReport.ts";
import { invoicePdf, specPdf } from "./pdfRender.ts";
import { reportPdf } from "./pdfReport.ts";
import { reportThumb } from "./reportThumb.ts";
import { objectStore } from "./storage.ts";

type PdfUser = { id: number; agency: Agency | "ALL" };
export type PdfFile = { name: string; body: Buffer };

const fileName = (s: string) => `${s.replace(/[/\\:*?"<>|\s]+/g, " ").trim().slice(0, 120)}.pdf`;

/** null = tidak ada atau bukan divisinya (tidak dibedakan). */
export async function invoiceFile(conn: DB, u: PdfUser, id: number): Promise<PdfFile | null> {
  const inv = getInvoice(conn, id);
  if (!inv || !canAccess(u, inv.agency)) return null;
  // Dimuat saat dipakai: lib/pdfPhotos.ts khusus server ("server-only").
  const photos = inv.photos.length ? await (await import("./pdfPhotos.ts")).loadPhotos(conn, objectStore(), inv.photos) : [];
  return { name: fileName(inv.code), body: await invoicePdf(inv, getProfile(conn, inv.agency, inv.profile_id), photos) };
}

/** Dokumen buatan Sora; aksesnya mengikuti percakapannya. */
export async function docFile(conn: DB, u: PdfUser, id: number): Promise<PdfFile | null> {
  const d = getPdf(conn, u, id);
  return d && { name: fileName(`${AGENCIES[d.agency]} ${d.title} ${d.spec.date}`), body: await specPdf(d.agency, { ...d.spec, project: d.spec.project && hideCodes(conn, d.agency, d.spec.project) }, getProfile(conn, d.agency)) };
}

/** Laporan klien; aksesnya mengikuti divisi proyeknya. */
export async function reportFile(conn: DB, u: PdfUser, id: number): Promise<PdfFile | null> {
  const r = getReport(conn, u, id);
  if (!r) return null;
  const images = new Map<number, Buffer>();
  await Promise.all((r.data.social?.top.slice(0, 5) ?? []).map(async ({ post }) => { const b = post !== undefined && (await reportThumb(conn, r, post)); if (b) images.set(post, b); }));
  return { name: fileName(reportTitle(r)), body: await reportPdf(r, getProfile(conn, r.agency), images) };
}

export const pdfFile = (conn: DB, u: PdfUser, r: PdfRow) => (r.invoice_id ? invoiceFile(conn, u, r.invoice_id) : r.report_id ? reportFile(conn, u, r.report_id) : docFile(conn, u, r.id));

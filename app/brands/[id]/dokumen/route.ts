import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { AiError, extractBrandCards } from "@/lib/ai";
import { MAX_BRIEF_FILES, MAX_BRIEF_TOTAL_BYTES, checkBriefFiles } from "@/lib/briefFiles";
import { brandContext, getBrand, saveDocumentCards } from "@/lib/brands";
import { db } from "@/lib/db";
import { fmtBytes } from "@/lib/util";
import { m, plural } from "@/lib/i18n";

// Kartu brand dari dokumen: AI membaca company profile atau brand guideline (PDF/gambar) dan menyusun
// kartu yang menunggu persetujuan. Berkasnya hanya diteruskan ke layanan AI, tidak disimpan; nama dan
// halamannya dicatat sebagai sumber kartu. Route handler, bukan server action, dengan alasan yang sama
// seperti app/asisten/kirim/route.ts: login, hak, dan ukuran dicek sebelum isi kiriman dibaca.
// Jawaban JSON: { message } atau { error }.

const fail = (status: number, error: string) => Response.json({ error }, { status });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return fail(401, m("Sesi Anda telah berakhir. Muat ulang halaman, lalu masuk kembali.", "Your session has expired. Reload the page and sign in again."));
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return fail(403, m("Permintaan ditolak.", "Request denied."));
  const id = Number((await params).id);
  const conn = db();
  const brand = Number.isSafeInteger(id) ? getBrand(conn, user, id) : null;
  if (!brand) return fail(404, m("Brand tidak ditemukan.", "Brand not found."));
  const context = brandContext(conn, user, id);
  if (!context) return fail(400, m("Brand ini sudah diarsipkan.", "This brand is archived."));
  const length = Number(req.headers.get("content-length"));
  if (!Number.isFinite(length) || length <= 0) return fail(411, m("Permintaan tidak valid.", "Invalid request."));
  if (length > MAX_BRIEF_TOTAL_BYTES + 64 * 1024) return fail(413, m(`Total ukuran file melebihi batas (maksimal ${fmtBytes(MAX_BRIEF_TOTAL_BYTES)}).`, `Total file size exceeds the limit (maximum ${fmtBytes(MAX_BRIEF_TOTAL_BYTES)}).`));
  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return fail(400, m("Permintaan tidak valid.", "Invalid request."));
  }
  const uploads = fd.getAll("files").filter((v): v is File => typeof v !== "string" && v.size > 0);
  if (uploads.length === 0) return fail(400, m("Pilih dokumen terlebih dahulu.", "Select a document first."));
  if (uploads.length > MAX_BRIEF_FILES) return fail(400, m(`Maksimal ${MAX_BRIEF_FILES} file per pengiriman.`, `Maximum ${MAX_BRIEF_FILES} files per submission.`));
  const checked = checkBriefFiles(await Promise.all(uploads.map(async (f) => ({ name: f.name, data: Buffer.from(await f.arrayBuffer()) }))));
  if (!checked.ok) return fail(400, checked.error);

  let cards;
  try {
    ({ cards } = await extractBrandCards({ brandName: brand.name, brand: context.text, files: checked.files }, user.id));
  } catch (e) {
    if (!(e instanceof AiError)) console.error("[kartu dari dokumen]", e);
    return fail(502, e instanceof AiError ? e.message : m("Layanan AI sedang mengalami gangguan. Coba lagi beberapa saat lagi.", "The AI service is temporarily unavailable. Try again shortly."));
  }
  if (cards.length === 0) return fail(422, m("Dokumen ini tidak memuat informasi brand.", "This document contains no brand information."));
  const saved = saveDocumentCards(
    conn,
    user,
    id,
    cards.map((c) => ({
      category: c.category,
      body: c.body,
      source: `${checked.files[c.file - 1]?.name ?? checked.files.map((f) => f.name).join(", ")}${c.pages ? `, hlm. ${c.pages}` : ""}`,
    })),
  );
  const made = saved.created + saved.revised;
  const skipped = saved.skipped.length ? m(` Dilewati: ${saved.skipped.join(", ")}.`, ` Skipped: ${saved.skipped.join(", ")}.`) : "";
  if (!made) return fail(422, m(`Tidak ada kartu baru dari dokumen ini.${skipped}`, `No new cards from this document.${skipped}`));
  revalidatePath("/", "layout"); // tanda jumlah di sidebar
  return Response.json({ message: m(`${made} kartu menunggu persetujuan.${skipped}`, `${made} ${plural(made, "card")} pending approval.${skipped}`) });
}

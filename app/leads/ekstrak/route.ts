import { currentUser } from "@/lib/auth";
import { AiError, extractLead, extractLeadFromFiles } from "@/lib/ai";
import { MAX_BRIEF_FILES, MAX_BRIEF_TOTAL_BYTES, checkBriefFiles } from "@/lib/briefFiles";
import { db } from "@/lib/db";
import { fmtBytes, str } from "@/lib/util";

// Lead baru dari chat WhatsApp, berkas brief (PDF/gambar), atau keduanya: AI mengisi draf lead.
// Route handler, bukan server action, supaya login dan ukuran kiriman diperiksa SEBELUM isi
// kiriman dibaca ke memori (server action menguraikan seluruh isi dulu dan dibatasi 1 MB).
// Jawaban JSON: { id } atau { error }.

const fail = (status: number, error: string) => Response.json({ error }, { status });
const MIN_CHAT = 20;

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return fail(401, "Sesi berakhir. Muat ulang halaman lalu login lagi.");
  // Cookie sesi SameSite=Lax sudah tidak ikut pada POST lintas situs; ini pagar kedua.
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return fail(403, "Permintaan ditolak.");
  const length = Number(req.headers.get("content-length"));
  if (!Number.isFinite(length) || length <= 0) return fail(411, "Kiriman tidak valid.");
  // Kelonggaran 256 KB untuk teks chat dan pembungkus multipart.
  if (length > MAX_BRIEF_TOTAL_BYTES + 256 * 1024) return fail(413, `Total berkas terlalu besar (maks ${fmtBytes(MAX_BRIEF_TOTAL_BYTES)}).`);
  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return fail(400, "Kiriman tidak valid.");
  }
  const raw = str(fd, "raw", 20000);
  const uploads = fd.getAll("files").filter((v): v is File => typeof v !== "string" && v.size > 0);
  if (uploads.length > MAX_BRIEF_FILES) return fail(400, `Maksimal ${MAX_BRIEF_FILES} berkas sekali kirim.`);
  if (uploads.length === 0 && (!raw || raw.length < MIN_CHAT)) return fail(400, `Tempel isi chat WhatsApp (minimal ${MIN_CHAT} karakter) atau lampirkan berkas brief.`);
  const checked = checkBriefFiles(await Promise.all(uploads.map(async (f) => ({ name: f.name, data: Buffer.from(await f.arrayBuffer()) }))));
  if (!checked.ok) return fail(400, checked.error);

  let lead;
  try {
    lead = checked.files.length > 0 ? await extractLeadFromFiles(checked.files, raw, user.id) : await extractLead(raw!, user.id);
  } catch (e) {
    if (!(e instanceof AiError)) console.error("[lead ekstrak]", e);
    return fail(502, e instanceof AiError ? e.message : "Terjadi kesalahan saat memanggil AI.");
  }
  // Berkasnya tidak disimpan; yang dicatat hanya namanya, supaya sumber lead bisa dilacak.
  const source = [raw, checked.files.length > 0 ? `[Berkas yang dibaca AI, tidak disimpan di aplikasi: ${checked.files.map((f) => f.name).join(", ")}]` : null].filter(Boolean).join("\n\n");
  const info = db()
    .prepare(
      `INSERT INTO leads (agency, client_name, contact_name, phone, city, summary, services, budget_text,
         deadline_text, missing_info, raw_text, owner_id, ai_extracted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    )
    .run(
      lead.agency === "tidak_jelas" ? null : lead.agency,
      lead.client_name.slice(0, 200),
      lead.contact_name,
      lead.phone,
      lead.city,
      lead.summary,
      lead.services.join(", "),
      lead.budget_text,
      lead.deadline_text,
      lead.missing_info.join("\n"),
      source,
      user.id,
    );
  return Response.json({ id: Number(info.lastInsertRowid) });
}

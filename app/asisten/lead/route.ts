import { currentUser } from "@/lib/auth";
import { AiError, extractLead, extractLeadFromFiles } from "@/lib/ai";
import { MAX_BRIEF_FILES, MAX_BRIEF_TOTAL_BYTES, checkBriefFiles } from "@/lib/briefFiles";
import { MAX_MESSAGE_CHARS, saveReply, startTurn, undoTurn } from "@/lib/assistant";
import { db } from "@/lib/db";
import { fmtBytes, intOrNull, str } from "@/lib/util";

// Lead baru dari Asisten: chat WhatsApp yang ditempel, berkas brief (PDF/gambar), atau keduanya.
// AI mengisi draf lead (sama dengan form lama di halaman Lead), lalu permintaan dan hasilnya
// dicatat sebagai satu giliran di chat umum Asisten. Pengguna sendiri yang menekan tombolnya.
// Route handler, bukan server action, supaya login dan ukuran kiriman diperiksa SEBELUM isi
// kiriman dibaca ke memori (server action menguraikan seluruh isi dulu dan dibatasi 1 MB).
// Jawaban JSON: { id, chatId } atau { error }.

const fail = (status: number, error: string) => Response.json({ error }, { status });
const MIN_CHAT = 20;

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return fail(401, "Sesi kamu udah habis. Refresh, lalu login lagi.");
  // Cookie sesi SameSite=Lax sudah tidak ikut pada POST lintas situs; ini pagar kedua.
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return fail(403, "Permintaan ditolak.");
  const length = Number(req.headers.get("content-length"));
  if (!Number.isFinite(length) || length <= 0) return fail(411, "Permintaannya nggak valid.");
  // Kelonggaran 256 KB untuk teks chat dan pembungkus multipart.
  if (length > MAX_BRIEF_TOTAL_BYTES + 256 * 1024) return fail(413, `Total file kebesaran (maks ${fmtBytes(MAX_BRIEF_TOTAL_BYTES)}).`);
  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return fail(400, "Permintaannya nggak valid.");
  }
  const raw = str(fd, "raw", 20000);
  const uploads = fd.getAll("files").filter((v): v is File => typeof v !== "string" && v.size > 0);
  if (uploads.length > MAX_BRIEF_FILES) return fail(400, `Maks ${MAX_BRIEF_FILES} file sekali kirim.`);
  if (uploads.length === 0 && (!raw || raw.length < MIN_CHAT)) return fail(400, `Tempel chat WA (min. ${MIN_CHAT} karakter) atau lampirin file brief.`);
  const chatId = intOrNull(fd, "chat_id");
  const checked = checkBriefFiles(await Promise.all(uploads.map(async (f) => ({ name: f.name, data: Buffer.from(await f.arrayBuffer()) }))));
  if (!checked.ok) return fail(400, checked.error);

  // Catatan di chat: teks dipotong supaya muat satu pesan; isi lengkap tetap tersimpan di lead.
  const names = checked.files.map((f) => f.name).join(", ");
  const tail = names ? `\n\nLampiran: ${names}` : "";
  const room = MAX_MESSAGE_CHARS - 40 - tail.length;
  const quote = raw ? (raw.length > room ? `${raw.slice(0, Math.max(room, 0))}…` : raw) : "";
  const note = `Bikin lead${quote ? ` dari chat ini:\n${quote}` : " dari file."}${tail}`.slice(0, MAX_MESSAGE_CHARS);
  const conn = db();
  const turn = startTurn(conn, { user, scope: { kind: "umum" }, chatId, text: note });
  if (!turn.ok) return fail(turn.error.includes("nggak ketemu") ? 404 : 400, turn.error);
  if (turn.scope.kind !== "umum") {
    undoTurn(conn, turn);
    return fail(400, "Lead cuma bisa dibuat dari chat umum.");
  }

  let lead;
  try {
    lead = checked.files.length > 0 ? await extractLeadFromFiles(checked.files, raw, user.id) : await extractLead(raw!, user.id);
  } catch (e) {
    undoTurn(conn, turn);
    if (!(e instanceof AiError)) console.error("[lead ekstrak]", e);
    return fail(502, e instanceof AiError ? e.message : "AI-nya lagi error. Coba lagi sebentar.");
  }
  // Berkasnya tidak disimpan; yang dicatat hanya namanya, supaya sumber lead bisa dilacak.
  const source = [raw, checked.files.length > 0 ? `[Berkas yang dibaca AI, tidak disimpan di aplikasi: ${checked.files.map((f) => f.name).join(", ")}]` : null].filter(Boolean).join("\n\n");
  const info = conn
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
  const id = Number(info.lastInsertRowid);
  const missing = lead.missing_info.length ? ` Yang belum ada: ${lead.missing_info.slice(0, 5).join("; ")}.` : "";
  saveReply(conn, turn.chatId, `Lead "${lead.client_name.slice(0, 200)}" sudah dibuat.${missing} Cek dulu sebelum dipakai: /leads/${id}`);
  return Response.json({ id, chatId: turn.chatId });
}

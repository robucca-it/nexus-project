import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { AiError, isUnreadable, streamChat } from "@/lib/ai";
import { MAX_TOOL_ROUNDS, TOOLS, TOOL_LABELS, runTool, type ToolChat } from "@/lib/assistantTools";
import { todayWIB } from "@/lib/util";
import { busyChats as busy, chatContext, saveReply, startTurn, undoTurn, type Scope } from "@/lib/assistant";
import { MAX_BRIEF_FILES, MAX_BRIEF_TOTAL_BYTES, checkBriefFiles, type BriefFile } from "@/lib/briefFiles";
import { CHECK_REQUEST, READ_FILE_TOOL, dropFiles, filesNote, holdFiles, readStoredFile, webFiles, withFiles } from "@/lib/chatFiles";
import { REPORT_TOOL, sendReport } from "@/lib/clientReport";
import { db } from "@/lib/db";
import { objectStore } from "@/lib/storage";
import { fmtBytes } from "@/lib/util";
import { m } from "@/lib/i18n";
import { getT } from "@/lib/i18nServer";

// Kirim satu pesan ke Asisten dan alirkan jawabannya (Server-Sent Events):
//   {t:"d", v:"potongan teks"}  berkali-kali
//   {t:"tool", v:"Memeriksa tugas"}  Asisten sedang membaca data (alat, lib/assistantTools.ts)
//   {t:"done", chatId}          jawaban lengkap sudah tersimpan
//   {t:"err", v:"pesan"}        gagal; pesan pengguna tadi dibatalkan (tidak tersimpan)
// Jawaban tetap diselesaikan dan disimpan walau browser menutup sambungan di tengah jalan.
// chatId null = percakapan baru di konteks proyek/brand/umum; akses dicek di lib/assistant.ts.
// Kiriman: JSON, atau multipart (data = JSON yang sama, files = PDF/gambar) bila ada lampiran. Lampiran hanya
// dipegang sementara di memori (lib/chatFiles.ts); yang tersimpan di percakapan hanya namanya.

const Input = z.object({
  chatId: z.number().int().positive().nullable(),
  projectId: z.number().int().positive().nullable().default(null),
  brandId: z.number().int().positive().nullable().default(null),
  text: z.string().max(20_000),
});
const fail = (status: number, error: string) => Response.json({ error }, { status });

/** Isi kiriman. Ukurannya diperiksa sebelum dibaca ke memori. */
async function readBody(req: Request): Promise<{ data: unknown; files: BriefFile[] } | Response> {
  if (!(req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) return { data: await req.json().catch(() => null), files: [] };
  const length = Number(req.headers.get("content-length"));
  if (!Number.isFinite(length) || length <= 0) return fail(411, m("Permintaan tidak valid.", "Invalid request."));
  // Kelonggaran 256 KB untuk teks dan pembungkus multipart.
  if (length > MAX_BRIEF_TOTAL_BYTES + 256 * 1024) return fail(413, m(`Total ukuran file melebihi batas (maksimal ${fmtBytes(MAX_BRIEF_TOTAL_BYTES)}).`, `Total file size exceeds the limit (maximum ${fmtBytes(MAX_BRIEF_TOTAL_BYTES)}).`));
  let data: unknown, uploads: File[];
  try {
    const fd = await req.formData();
    data = JSON.parse(String(fd.get("data")));
    uploads = fd.getAll("files").filter((v): v is File => typeof v !== "string" && v.size > 0);
  } catch {
    return fail(400, m("Permintaan tidak valid.", "Invalid request."));
  }
  if (uploads.length > MAX_BRIEF_FILES) return fail(400, m(`Maksimal ${MAX_BRIEF_FILES} file per pengiriman.`, `Maximum ${MAX_BRIEF_FILES} files per submission.`));
  const checked = checkBriefFiles(await Promise.all(uploads.map(async (f) => ({ name: f.name, data: Buffer.from(await f.arrayBuffer()) }))));
  return checked.ok ? { data, files: checked.files } : fail(400, checked.error);
}

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return fail(401, m("Sesi Anda telah berakhir. Muat ulang halaman, lalu masuk kembali.", "Your session has expired. Reload the page and sign in again."));
  // Cookie sesi SameSite=Lax sudah tidak ikut pada POST lintas situs; ini pagar kedua.
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return fail(403, m("Permintaan ditolak.", "Request denied."));
  const sent = await readBody(req);
  if (sent instanceof Response) return sent;
  const input = Input.safeParse(sent.data);
  if (!input.success) return fail(400, m("Pesan tidak valid.", "Invalid message."));
  const { chatId, projectId, brandId } = input.data;
  const scope: Scope = projectId ? { kind: "proyek", projectId } : brandId ? { kind: "brand", brandId } : { kind: "umum" };
  const conn = db();
  const t = await getT();
  const asked = input.data.text.trim() || (sent.files.length ? t(CHECK_REQUEST) : "");
  const text = sent.files.length ? `${asked}\n\n${t("Lampiran", "Attachments")}: ${sent.files.map((f) => f.name).join(", ")}` : asked;
  if (chatId !== null && busy.has(chatId)) return fail(409, m("Sora masih menjawab. Tunggu hingga selesai.", "Sora is still responding. Wait until it finishes."));
  const turn = startTurn(conn, { user, scope, chatId, text });
  if (!turn.ok) return fail(turn.code === "not_found" ? 404 : 400, turn.error);
  // Konteks dibangun ulang tiap giliran, jadi akses yang dicabut atau proyek yang dihapus langsung berlaku.
  const ctx = chatContext(conn, user, turn.scope);
  if (!ctx) {
    undoTurn(conn, turn);
    return fail(404, m("Proyek atau brand tidak ditemukan.", "Project or brand not found."));
  }
  busy.add(turn.chatId);
  const fileKey = webFiles(turn.chatId);
  // Nomor percakapan yang dihapus bisa dipakai lagi oleh SQLite: percakapan baru tidak boleh mewarisi filenya.
  if (turn.createdChat) dropFiles(fileKey);
  if (sent.files.length) holdFiles(fileKey, sent.files);
  const turns = withFiles(turn.turns, fileKey, turn.chatId);

  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const send = (ev: object) => {
        if (!open) return;
        try {
          controller.enqueue(enc.encode(`data: ${JSON.stringify(ev)}\n\n`));
        } catch {
          open = false; // browser sudah pergi; jawaban tetap diselesaikan dan disimpan
        }
      };
      void (async () => {
        try {
          const today = todayWIB();
          const chat: ToolChat = { kind: ctx.kind, chatId: turn.chatId, messageId: turn.messageId, projectId: turn.scope.kind === "proyek" ? turn.scope.projectId : null, brandId: ctx.brand?.brandId ?? null, brandRead: null };
          const store = objectStore();
          const read: BriefFile[] = [];
          const tools = {
            defs: [...TOOLS, REPORT_TOOL, READ_FILE_TOOL],
            maxRounds: MAX_TOOL_ROUNDS,
            onRound: () => { chat.brandFresh = false; },
            run: (name: string, input: unknown) => name === READ_FILE_TOOL.name ? readStoredFile(conn, store, user, input, read) : name === REPORT_TOOL.name ? sendReport(conn, user, chat, input) : runTool(conn, user, chat, name, input, today),
            onTool: (name: string) => send({ t: "tool", v: TOOL_LABELS[name] ?? m("Memeriksa data", "Checking data") }),
          };
          const r = await streamChat("assistant_chat", user.id, `${ctx.context}\n${filesNote(turns)}`, turns, (v) => send({ t: "d", v }), ctx.brand?.text ?? null, ctx.kind, tools, t.lang);
          saveReply(conn, turn.chatId, r.truncated ? `${r.text}\n\n${t("(Jawaban terpotong karena terlalu panjang. Minta Sora melanjutkan bila perlu.)", "(The response was cut off because it was too long. Ask Sora to continue if needed.)")}` : r.text);
          send({ t: "done", chatId: turn.chatId });
        } catch (e) {
          undoTurn(conn, turn);
          // File yang ditolak AI jangan ikut menggagalkan pertanyaan berikutnya.
          if (isUnreadable(e)) dropFiles(fileKey);
          if (!(e instanceof AiError)) console.error("[asisten]", e);
          send({ t: "err", v: e instanceof AiError ? e.message : m("Sora gagal menjawab. Silakan coba lagi.", "Sora could not respond. Please try again.") });
        } finally {
          busy.delete(turn.chatId);
          try {
            if (open) controller.close();
          } catch {
            // aliran sudah dibatalkan browser
          }
        }
      })();
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
}

import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { canTouch } from "@/lib/access";
import { AiError, streamChat } from "@/lib/ai";
import { projectContext, saveReply, startTurn, undoTurn } from "@/lib/assistant";
import { brandContext } from "@/lib/brands";
import { db } from "@/lib/db";

// Kirim satu pesan ke asisten proyek dan alirkan jawabannya (Server-Sent Events):
//   {t:"d", v:"potongan teks"}  berkali-kali
//   {t:"done", chatId}          jawaban lengkap sudah tersimpan
//   {t:"err", v:"pesan"}        gagal; pesan pengguna tadi dibatalkan (tidak tersimpan)
// Jawaban tetap diselesaikan dan disimpan walau browser menutup sambungan di tengah jalan.

const Input = z.object({ chatId: z.number().int().positive().nullable(), text: z.string().max(20_000) });
const fail = (status: number, error: string) => Response.json({ error }, { status });

// Satu jawaban pada satu waktu per percakapan (app berjalan sebagai satu proses).
const busy = new Set<number>();

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return fail(401, "Sesi berakhir. Muat ulang halaman lalu login lagi.");
  // Cookie sesi SameSite=Lax sudah tidak ikut pada POST lintas situs; ini pagar kedua.
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return fail(403, "Permintaan ditolak.");
  const projectId = Number((await ctx.params).id);
  const conn = db();
  if (!Number.isSafeInteger(projectId) || !canTouch(conn, user, "project", projectId)) return fail(404, "Proyek tidak ditemukan.");
  const input = Input.safeParse(await req.json().catch(() => null));
  if (!input.success) return fail(400, "Pesan tidak valid.");
  const context = projectContext(conn, projectId);
  if (!context) return fail(404, "Proyek tidak ditemukan.");
  // Pengetahuan resmi brand proyek ini (bila ada). Akses brand diperiksa ulang di brandContext.
  const brandId = (conn.prepare("SELECT brand_id FROM projects WHERE id=?").get(projectId) as { brand_id: number | null }).brand_id;
  const brand = brandId ? brandContext(conn, user, brandId) : null;
  if (input.data.chatId !== null && busy.has(input.data.chatId)) return fail(409, "Asisten masih menjawab di percakapan ini. Tunggu sampai selesai.");
  const turn = startTurn(conn, { projectId, chatId: input.data.chatId, userId: user.id, text: input.data.text });
  if (!turn.ok) return fail(400, turn.error);
  busy.add(turn.chatId);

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
          const r = await streamChat("assistant_chat", user.id, context, turn.turns, (v) => send({ t: "d", v }), brand?.text ?? null);
          saveReply(conn, turn.chatId, r.truncated ? `${r.text}\n\n(Jawaban terpotong karena terlalu panjang. Minta asisten melanjutkan bila perlu.)` : r.text);
          send({ t: "done", chatId: turn.chatId });
        } catch (e) {
          undoTurn(conn, turn);
          if (!(e instanceof AiError)) console.error("[asisten]", e);
          send({ t: "err", v: e instanceof AiError ? e.message : "Asisten gagal menjawab. Coba lagi." });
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

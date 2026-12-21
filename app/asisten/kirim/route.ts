import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { AiError, streamChat } from "@/lib/ai";
import { MAX_TOOL_ROUNDS, TOOLS, TOOL_LABELS, runTool } from "@/lib/assistantTools";
import { todayWIB } from "@/lib/util";
import { chatContext, saveReply, startTurn, undoTurn, type Scope } from "@/lib/assistant";
import { db } from "@/lib/db";

// Kirim satu pesan ke Asisten dan alirkan jawabannya (Server-Sent Events):
//   {t:"d", v:"potongan teks"}  berkali-kali
//   {t:"tool", v:"Lagi cek tugas"}  Asisten sedang membaca data (alat, lib/assistantTools.ts)
//   {t:"done", chatId}          jawaban lengkap sudah tersimpan
//   {t:"err", v:"pesan"}        gagal; pesan pengguna tadi dibatalkan (tidak tersimpan)
// Jawaban tetap diselesaikan dan disimpan walau browser menutup sambungan di tengah jalan.
// chatId null = percakapan baru di konteks proyek/brand/umum; akses dicek di lib/assistant.ts.

const Input = z.object({
  chatId: z.number().int().positive().nullable(),
  projectId: z.number().int().positive().nullable().default(null),
  brandId: z.number().int().positive().nullable().default(null),
  text: z.string().max(20_000),
});
const fail = (status: number, error: string) => Response.json({ error }, { status });

// Satu jawaban pada satu waktu per percakapan (app berjalan sebagai satu proses).
const busy = new Set<number>();

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return fail(401, "Sesi kamu udah habis. Refresh, lalu login lagi.");
  // Cookie sesi SameSite=Lax sudah tidak ikut pada POST lintas situs; ini pagar kedua.
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return fail(403, "Permintaan ditolak.");
  const input = Input.safeParse(await req.json().catch(() => null));
  if (!input.success) return fail(400, "Pesan nggak valid.");
  const { chatId, projectId, brandId, text } = input.data;
  const scope: Scope = projectId ? { kind: "proyek", projectId } : brandId ? { kind: "brand", brandId } : { kind: "umum" };
  const conn = db();
  if (chatId !== null && busy.has(chatId)) return fail(409, "Sora masih jawab. Tunggu sampai selesai.");
  const turn = startTurn(conn, { user, scope, chatId, text });
  if (!turn.ok) return fail(turn.error.includes("nggak ketemu") ? 404 : 400, turn.error);
  // Konteks dibangun ulang tiap giliran, jadi akses yang dicabut atau proyek yang dihapus langsung berlaku.
  const ctx = chatContext(conn, user, turn.scope);
  if (!ctx) {
    undoTurn(conn, turn);
    return fail(404, "Proyek atau brand-nya nggak ketemu.");
  }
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
          const today = todayWIB();
          const chat = { kind: ctx.kind, chatId: turn.chatId, messageId: turn.messageId, projectId: turn.scope.kind === "proyek" ? turn.scope.projectId : null, brandId: ctx.brand?.brandId ?? null, brandRead: null };
          const tools = {
            defs: TOOLS,
            maxRounds: MAX_TOOL_ROUNDS,
            run: (name: string, input: unknown) => runTool(conn, user, chat, name, input, today),
            onTool: (name: string) => send({ t: "tool", v: TOOL_LABELS[name] ?? "Lagi cek data" }),
          };
          const r = await streamChat("assistant_chat", user.id, ctx.context, turn.turns, (v) => send({ t: "d", v }), ctx.brand?.text ?? null, ctx.kind, tools);
          saveReply(conn, turn.chatId, r.truncated ? `${r.text}\n\n(Jawaban terpotong karena terlalu panjang. Minta asisten melanjutkan bila perlu.)` : r.text);
          send({ t: "done", chatId: turn.chatId });
        } catch (e) {
          undoTurn(conn, turn);
          if (!(e instanceof AiError)) console.error("[asisten]", e);
          send({ t: "err", v: e instanceof AiError ? e.message : "Sora gagal jawab. Coba tanya lagi." });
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

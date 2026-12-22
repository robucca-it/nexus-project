import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { AiError, streamChat } from "@/lib/ai";
import { MAX_TOOL_ROUNDS, TOOLS, TOOL_LABELS, runTool } from "@/lib/assistantTools";
import { todayWIB } from "@/lib/util";
import { busyChats as busy, chatContext, saveReply, startTurn, undoTurn, type Scope } from "@/lib/assistant";
import { db } from "@/lib/db";
import { m } from "@/lib/i18n";
import { getT } from "@/lib/i18nServer";

// Kirim satu pesan ke Asisten dan alirkan jawabannya (Server-Sent Events):
//   {t:"d", v:"potongan teks"}  berkali-kali
//   {t:"tool", v:"Memeriksa tugas"}  Asisten sedang membaca data (alat, lib/assistantTools.ts)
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

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return fail(401, m("Sesi Anda telah berakhir. Muat ulang halaman, lalu masuk kembali.", "Your session has expired. Reload the page and sign in again."));
  // Cookie sesi SameSite=Lax sudah tidak ikut pada POST lintas situs; ini pagar kedua.
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return fail(403, m("Permintaan ditolak.", "Request denied."));
  const input = Input.safeParse(await req.json().catch(() => null));
  if (!input.success) return fail(400, m("Pesan tidak valid.", "Invalid message."));
  const { chatId, projectId, brandId, text } = input.data;
  const scope: Scope = projectId ? { kind: "proyek", projectId } : brandId ? { kind: "brand", brandId } : { kind: "umum" };
  const conn = db();
  const t = await getT();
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
            onTool: (name: string) => send({ t: "tool", v: TOOL_LABELS[name] ?? m("Memeriksa data", "Checking data") }),
          };
          const r = await streamChat("assistant_chat", user.id, ctx.context, turn.turns, (v) => send({ t: "d", v }), ctx.brand?.text ?? null, ctx.kind, tools, t.lang);
          saveReply(conn, turn.chatId, r.truncated ? `${r.text}\n\n${t("(Jawaban terpotong karena terlalu panjang. Minta Sora melanjutkan bila perlu.)", "(The response was cut off because it was too long. Ask Sora to continue if needed.)")}` : r.text);
          send({ t: "done", chatId: turn.chatId });
        } catch (e) {
          undoTurn(conn, turn);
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

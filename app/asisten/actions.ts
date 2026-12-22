"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { AiError, proposeBrandMemory } from "@/lib/ai";
import { chatContext, chatTranscript, deleteChat, getChat, scopeHref } from "@/lib/assistant";
import { proposalTargets, saveAiProposals } from "@/lib/brands";
import { cancelAction, getAction } from "@/lib/assistantActions";
import { runAction } from "@/lib/assistantRun";
import { approveChange, cancelChange, getChange, maySee, rejectChange } from "@/lib/assistantChanges";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { intOrNull } from "@/lib/util";
import { m, pick, plural } from "@/lib/i18n";

/**
 * Hapus satu percakapan. Chat proyek/brand: semua anggota divisinya boleh (sama dengan hapus tugas).
 * Chat umum: hanya pembuatnya, karena orang lain memang tidak bisa melihatnya.
 */
export async function deleteChatAction(fd: FormData) {
  const user = await requireUser();
  const chatId = intOrNull(fd, "chat_id");
  const conn = db();
  const chat = chatId ? getChat(conn, user, chatId) : null;
  if (!chat || !deleteChat(conn, user, chat.id)) redirect(`/asisten?err=${encodeURIComponent(m("Percakapan tidak ditemukan.", "Conversation not found."))}`);
  const back = scopeHref(chat.scope);
  redirect(`${back}${back.includes("?") ? "&" : "?"}ok=${encodeURIComponent(m("Percakapan dihapus.", "Conversation deleted."))}`);
}

/**
 * Minta AI menyusun usulan Brand Memory dari satu percakapan proyek atau brand. Usulan masuk
 * antrean persetujuan brand sebagai draf (tidak pernah langsung resmi). Boleh untuk semua anggota
 * divisi, sama seperti menulis draf kartu.
 */
export async function proposeMemoryAction(fd: FormData) {
  const user = await requireUser();
  const chatId = intOrNull(fd, "chat_id");
  const conn = db();
  const chat = chatId ? getChat(conn, user, chatId) : null;
  if (!chat) redirect(`/asisten?err=${encodeURIComponent(m("Percakapan tidak ditemukan.", "Conversation not found."))}`);
  const back = (kind: "ok" | "err", msg: string): never => redirect(`/asisten?c=${chat.id}&${kind}=${encodeURIComponent(msg)}`);
  const ctx = chatContext(conn, user, chat.scope);
  const brand = ctx?.brand ?? null;
  if (!brand) back("err", m("Percakapan ini belum terhubung ke brand aktif.", "This conversation is not linked to an active brand."));
  const transcript = chatTranscript(conn, user, chat.id);
  if (!transcript || transcript.messages < 2) back("err", m("Isi percakapan belum mencukupi.", "There is not enough conversation to work from."));
  const targets = proposalTargets(conn, user, brand!.brandId)
    .map((t) => `[id ${t.id}] ${t.category}: ${t.title}\n${t.body.length > 600 ? `${t.body.slice(0, 600)}…` : t.body}`)
    .join("\n\n");
  let result;
  try {
    result = await proposeBrandMemory({ brand: brand!.text, targets, transcript: transcript!.text }, user.id);
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
    back("err", e.message);
  }
  const proposals = result!.proposals.map((x) => ({ entryId: x.entry_id, category: x.category, title: x.title, body: x.body, reason: x.reason }));
  if (!proposals.length) back("ok", m(`Tidak ada usulan. ${result!.note}`, `No suggestions. ${result!.note}`).trim());
  const saved = saveAiProposals(conn, user, brand!.brandId, proposals, `Percakapan Sora: ${pick(chat.label, "id")}`);
  const made = saved.created + saved.revised;
  const msg = m(`${made} usulan dikirim ke Persetujuan${saved.skipped.length ? `; ${saved.skipped.length} dilewati: ${saved.skipped.join("; ")}` : ""}.`, `${made} ${plural(made, "suggestion")} sent to Approvals${saved.skipped.length ? `; ${saved.skipped.length} skipped: ${saved.skipped.join("; ")}` : ""}.`);
  if (!made) back("err", msg);
  redirect(`/persetujuan?ok=${encodeURIComponent(msg)}`);
}

/** Kartu draf yang boleh disentuh user: percakapannya harus boleh dilihat. */
async function actionGate(fd: FormData) {
  const user = await requireUser();
  const conn = db();
  const id = intOrNull(fd, "action_id");
  const a = id ? getAction(conn, id) : null;
  const chat = a ? getChat(conn, user, a.chat_id) : null;
  if (!a || !chat) redirect(`/asisten?err=${encodeURIComponent(m("Kartu tidak ditemukan.", "Card not found."))}`);
  const back = (kind: "ok" | "err", msg: string): never => redirect(`/asisten?c=${chat.id}&${kind}=${encodeURIComponent(msg)}#a${a.id}`);
  return { user, conn, a, back };
}

/** Jalankan kartu draf: AI membuat draf dan menyimpannya di proyek (lib/assistantRun.ts). */
export async function runActionAction(fd: FormData) {
  const { user, conn, a, back } = await actionGate(fd);
  const r = await runAction(conn, user, a.id);
  back(r.ok ? "ok" : "err", r.ok ? r.message : r.error);
}

export async function cancelActionAction(fd: FormData) {
  const { conn, a, back } = await actionGate(fd);
  const done = cancelAction(conn, a.id);
  back(done ? "ok" : "err", done ? m("Kartu dibatalkan.", "Card cancelled.") : m("Kartu ini tidak dapat dibatalkan.", "This card cannot be cancelled."));
}

/**
 * Setujui atau tolak usulan perubahan dari Sora. Hak dan konflik diperiksa di lib/assistantChanges.ts.
 * back = "persetujuan" (halaman antrean) atau "chat" (kartu di percakapan).
 */
async function changeGate(fd: FormData) {
  const user = await requireUser();
  const conn = db();
  const id = intOrNull(fd, "change_id");
  const c = id ? getChange(conn, id) : null;
  const toQueue = fd.get("back") === "persetujuan" || !c?.chat_id;
  const back = (kind: "ok" | "err", msg: string): never =>
    redirect(toQueue || !c ? `/persetujuan?${kind}=${encodeURIComponent(msg)}` : `/asisten?c=${c.chat_id}&${kind}=${encodeURIComponent(msg)}#u${c.id}`);
  if (!c || !maySee(user, c)) back("err", m("Usulan tidak ditemukan.", "Suggestion not found."));
  return { user, conn, c: c!, back };
}

export async function approveChangeAction(fd: FormData) {
  const { user, conn, c, back } = await changeGate(fd);
  const r = approveChange(conn, user, c.id);
  revalidatePath("/", "layout");
  back(r.ok ? "ok" : "err", r.ok ? r.message : r.error);
}

export async function rejectChangeAction(fd: FormData) {
  const { user, conn, c, back } = await changeGate(fd);
  const r = rejectChange(conn, user, c.id);
  revalidatePath("/", "layout");
  back(r.ok ? "ok" : "err", r.ok ? r.message : r.error);
}

export async function cancelChangeAction(fd: FormData) {
  const { user, conn, c, back } = await changeGate(fd);
  const r = cancelChange(conn, user, c.id);
  revalidatePath("/", "layout");
  back(r.ok ? "ok" : "err", r.ok ? r.message : r.error);
}

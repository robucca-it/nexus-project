"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canTouch } from "@/lib/access";
import { AiError, proposeBrandMemory } from "@/lib/ai";
import { chatTranscript, deleteChat } from "@/lib/assistant";
import { brandContext, proposalTargets, saveAiProposals } from "@/lib/brands";
import { db } from "@/lib/db";
import { intOrNull } from "@/lib/util";

/** Hapus satu percakapan asisten. Aturannya sama dengan hapus tugas: semua anggota divisi proyek boleh. */
export async function deleteChatAction(fd: FormData) {
  const user = await requireUser();
  const projectId = intOrNull(fd, "project_id");
  const chatId = intOrNull(fd, "chat_id");
  if (!projectId || !chatId || !canTouch(db(), user, "project", projectId)) redirect("/projects");
  deleteChat(db(), projectId, chatId);
  redirect(`/projects/${projectId}/asisten?ok=${encodeURIComponent("Percakapan dihapus.")}`);
}

/**
 * Minta AI menyusun usulan Brand Memory dari satu percakapan. Usulan masuk antrean persetujuan
 * brand sebagai draf (tidak pernah langsung resmi). Boleh untuk semua anggota divisi proyek,
 * sama seperti menulis draf kartu.
 */
export async function proposeMemoryAction(fd: FormData) {
  const user = await requireUser();
  const projectId = intOrNull(fd, "project_id");
  const chatId = intOrNull(fd, "chat_id");
  const conn = db();
  if (!projectId || !chatId || !canTouch(conn, user, "project", projectId)) redirect("/projects");
  const back = (kind: "ok" | "err", msg: string): never => redirect(`/projects/${projectId}/asisten?c=${chatId}&${kind}=${encodeURIComponent(msg)}`);
  const p = conn.prepare("SELECT code, title, brand_id FROM projects WHERE id=?").get(projectId) as { code: string; title: string; brand_id: number | null };
  const brand = p.brand_id ? brandContext(conn, user, p.brand_id) : null;
  if (!brand) back("err", "Proyek ini belum terhubung ke brand aktif.");
  const transcript = chatTranscript(conn, projectId, chatId);
  if (!transcript || transcript.messages < 2) back("err", "Percakapan belum cukup untuk diusulkan.");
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
  if (!proposals.length) back("ok", `Tidak ada usulan memori. ${result!.note}`.trim());
  const saved = saveAiProposals(conn, user, brand!.brandId, proposals, `Percakapan asisten proyek ${p.code}: ${p.title}`);
  const made = saved.created + saved.revised;
  const msg = `${made} usulan masuk antrean persetujuan brand${saved.skipped.length ? `; ${saved.skipped.length} dilewati: ${saved.skipped.join("; ")}` : ""}.`;
  if (!made) back("err", msg);
  redirect(`/brands/${brand!.brandId}?tab=usulan&ok=${encodeURIComponent(msg)}`);
}

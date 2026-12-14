"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canTouch } from "@/lib/access";
import { deleteChat } from "@/lib/assistant";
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

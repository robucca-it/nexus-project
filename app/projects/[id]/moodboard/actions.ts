"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { AiError, draftConcepts } from "@/lib/ai";
import { db } from "@/lib/db";
import { addBoardNote, deleteBoardNote, insertConcepts } from "@/lib/moodboard";
import { intOrNull, str } from "@/lib/util";

// Moodboard hanya untuk proyek WP Build; semua anggota divisi proyek (dan super admin) boleh mengubah.
type Proj = { id: number; agency: string; title: string; scope: string | null };

async function gate(fd: FormData): Promise<{ userId: number; p: Proj; path: string }> {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const p = id ? (db().prepare("SELECT id, agency, title, scope FROM projects WHERE id=?").get(id) as Proj | undefined) : undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) redirect("/projects");
  return { userId: user.id, p, path: `/projects/${p.id}/moodboard` };
}

function back(path: string, kind: "ok" | "err", msg: string): never {
  redirect(`${path}?${kind}=${encodeURIComponent(msg)}`);
}

export async function addNote(fd: FormData) {
  const { userId, p, path } = await gate(fd);
  const r = addBoardNote(db(), p.id, userId, { title: str(fd, "title", 300), body: str(fd, "body", 3000), url: str(fd, "url", 2100) });
  if (!r.ok) back(path, "err", r.error);
  back(path, "ok", "Catatan ditambahkan.");
}

export async function removeNote(fd: FormData) {
  const { p, path } = await gate(fd);
  const ok = deleteBoardNote(db(), p.id, intOrNull(fd, "id") ?? 0);
  back(path, ok ? "ok" : "err", ok ? "Catatan dihapus." : "Catatan tidak ditemukan.");
}

export async function aiConcepts(fd: FormData) {
  const { userId, p, path } = await gate(fd);
  if (!p.scope || p.scope.length < 20) back(path, "err", "Isi scope proyek dulu di halaman proyek (minimal 20 karakter) agar AI punya bahan.");
  let draft;
  try {
    draft = await draftConcepts({ title: p.title, scope: p.scope }, userId);
  } catch (e) {
    if (!(e instanceof AiError)) console.error("[moodboard]", e);
    back(path, "err", e instanceof AiError ? e.message : "Terjadi kesalahan saat memanggil AI.");
  }
  const r = insertConcepts(db(), p.id, userId, draft.directions);
  if (!r.ok) back(path, "err", r.error);
  back(path, "ok", `${r.items} arah konsep dari AI ditambahkan sebagai catatan. Ini bahan diskusi, bukan keputusan desain.`);
}

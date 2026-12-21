"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { AGENCIES, isKey, type Agency } from "@/lib/config";
import { db } from "@/lib/db";
import { createPetty, deletePetty, getPettyEntry, mayEditPetty, updatePetty, type PettyInput } from "@/lib/pettyCash";
import { intOrNull, str } from "@/lib/util";

// Petty cash: semua anggota divisi (dan super admin) boleh mencatat. Mengubah atau menghapus hanya
// yang mencatatnya atau admin divisi itu / super admin (lib/pettyCash.ts mayEditPetty).

function back(path: string, kind: "ok" | "err", msg: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg)}`);
}

function inputFrom(fd: FormData): PettyInput {
  return {
    kind: str(fd, "kind", 10), date: str(fd, "date", 20), amount: str(fd, "amount", 20), description: str(fd, "description", 400),
    category: str(fd, "category", 40), projectId: intOrNull(fd, "project_id"), note: str(fd, "note", 1000),
  };
}

const monthOf = (date: string | null) => (date && /^\d{4}-\d{2}/.test(date) ? date.slice(0, 7) : "");

export async function createPettyAction(fd: FormData) {
  const user = await requireUser();
  const agency = str(fd, "agency", 5);
  if (!isKey(AGENCIES, agency) || !canAccess(user, agency)) redirect("/petty-cash");
  const input = inputFrom(fd);
  const r = createPetty(db(), agency as Agency, input, user.id);
  const base = `/petty-cash?bulan=${monthOf(input.date)}`;
  if (!r.ok) back(base, "err", r.error);
  back(base, "ok", input.kind === "isi" ? "Isi kas dicatat." : "Pengeluaran dicatat.");
}

async function gate(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  const e = id ? getPettyEntry(db(), id) : null;
  if (!e || !canAccess(user, e.agency)) redirect("/petty-cash");
  if (!mayEditPetty(user, e)) back(`/petty-cash/${e.id}`, "err", "Cuma yang nyatat atau admin divisi yang bisa ubah.");
  return e;
}

export async function updatePettyAction(fd: FormData) {
  const e = await gate(fd);
  const input = inputFrom(fd);
  const r = updatePetty(db(), e.id, input);
  if (!r.ok) back(`/petty-cash/${e.id}`, "err", r.error);
  back(`/petty-cash?bulan=${monthOf(input.date)}`, "ok", "Catatan disimpan.");
}

export async function deletePettyAction(fd: FormData) {
  const e = await gate(fd);
  deletePetty(db(), e.id);
  back(`/petty-cash?bulan=${e.entry_date.slice(0, 7)}`, "ok", "Catatan dihapus.");
}

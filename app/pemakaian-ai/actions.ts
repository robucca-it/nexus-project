"use server";

import { redirect } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { setBudget } from "@/lib/aiUsage";
import { setMediaBudget } from "@/lib/media";

export async function saveAiBudget(fd: FormData) {
  const me = await requireSuperAdmin();
  const r = setBudget(db(), fd.get("budget"), me.id);
  redirect(`/pemakaian-ai?${r.ok ? `ok=${encodeURIComponent("Pagu disimpan.")}` : `err=${encodeURIComponent(r.error)}`}`);
}

export async function saveMediaBudget(fd: FormData) {
  const me = await requireSuperAdmin();
  const r = setMediaBudget(db(), fd.get("budget"), me.id);
  redirect(`/pemakaian-ai?${r.ok ? `ok=${encodeURIComponent("Pagu generate disimpan.")}` : `err=${encodeURIComponent(r.error)}`}#media`);
}

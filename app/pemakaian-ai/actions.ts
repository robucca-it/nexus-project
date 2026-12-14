"use server";

import { redirect } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { setBudget } from "@/lib/aiUsage";

export async function saveAiBudget(fd: FormData) {
  const me = await requireSuperAdmin();
  const r = setBudget(db(), fd.get("budget"), me.id);
  redirect(`/pemakaian-ai?${r.ok ? `ok=${encodeURIComponent("Pagu disimpan.")}` : `err=${encodeURIComponent(r.error)}`}`);
}

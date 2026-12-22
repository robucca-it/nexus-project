"use server";

import { redirect } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { setBudget } from "@/lib/aiUsage";
import { setMediaBudget } from "@/lib/media";
import { getKurs, rupiahToUsdInput, setKurs } from "@/lib/money";
import { m } from "@/lib/i18n";

const go = (ok: boolean, msg: string, hash = "") => redirect(`/pemakaian-ai?${ok ? "ok" : "err"}=${encodeURIComponent(msg)}${hash}`);

// Pagu diisi dalam Rupiah, disimpan dalam USD dengan kurs yang berlaku (tagihan penyedia dalam USD).
function budgetFrom(fd: FormData): string | null {
  return rupiahToUsdInput(fd.get("budget"), getKurs(db()));
}
const BAD = m("Batas anggaran harus berupa angka Rupiah, misalnya 900.000.", "The budget limit must be a Rupiah amount, for example 900.000.");

export async function saveAiBudget(fd: FormData) {
  const me = await requireSuperAdmin();
  const usd = budgetFrom(fd);
  const r = usd === null ? { ok: false as const, error: BAD } : setBudget(db(), usd, me.id);
  go(r.ok, r.ok ? m("Batas anggaran disimpan.", "Budget limit saved.") : usd === null ? BAD : m("Batas anggaran di luar rentang yang diizinkan.", "The budget limit is outside the allowed range."));
}

export async function saveMediaBudget(fd: FormData) {
  const me = await requireSuperAdmin();
  const usd = budgetFrom(fd);
  const r = usd === null ? { ok: false as const, error: BAD } : setMediaBudget(db(), usd, me.id);
  go(r.ok, r.ok ? m("Batas anggaran media disimpan.", "Media budget limit saved.") : usd === null ? BAD : m("Batas anggaran di luar rentang yang diizinkan.", "The budget limit is outside the allowed range."), "#media");
}

export async function saveKurs(fd: FormData) {
  const me = await requireSuperAdmin();
  const r = setKurs(db(), fd.get("kurs"), me.id);
  go(r.ok, r.ok ? m("Nilai tukar disimpan.", "Exchange rate saved.") : r.error, "#kurs");
}

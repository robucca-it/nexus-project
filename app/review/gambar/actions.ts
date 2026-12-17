"use server";

// Keputusan klien atas gambar kerja lewat link bertoken (tanpa login). Otorisasi = token
// (acak 128-bit, kedaluwarsa, bisa dicabut). Semua pemeriksaan ada di clientDrawingDecision.

import { redirect } from "next/navigation";
import { isTokenShape } from "@/lib/content";
import { db } from "@/lib/db";
import { clientDrawingDecision } from "@/lib/drawings";
import { intOrNull, str } from "@/lib/util";

export async function clientDrawingAction(fd: FormData) {
  const token = str(fd, "token", 40);
  if (!isTokenShape(token)) redirect("/review/gambar/invalid");
  const back = `/review/gambar/${token}`;
  const decision = str(fd, "decision", 10);
  if (decision !== "setuju" && decision !== "revisi") redirect(`${back}?err=${encodeURIComponent("Permintaannya nggak valid.")}`);
  const r = clientDrawingDecision(db(), { token, decision, author: str(fd, "author", 80), body: str(fd, "body", 2100), seen: intOrNull(fd, "v") });
  if (!r.ok) redirect(`${back}?err=${encodeURIComponent(r.error)}`);
  redirect(`${back}?ok=${encodeURIComponent(decision === "setuju" ? "Makasih, gambar disetujui!" : "Catatan revisi udah dikirim ke tim.")}`);
}

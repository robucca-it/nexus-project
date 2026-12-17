"use server";

// Satu-satunya mutasi tanpa login: keputusan klien lewat link pratinjau.
// Otorisasi = token link (acak 128-bit, kedaluwarsa, bisa dicabut). Validasi
// kepemilikan konten dan status ada di recordClientDecision (lib/content.ts).

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { isTokenShape, recordClientDecision } from "@/lib/content";
import { intOrNull, str } from "@/lib/util";

export async function clientDecision(fd: FormData) {
  const token = str(fd, "token", 40);
  if (!isTokenShape(token)) redirect("/review/invalid");
  const decision = str(fd, "decision", 10);
  const contentId = intOrNull(fd, "content_id");
  const back = `/review/${token}`;
  if ((decision !== "setuju" && decision !== "revisi") || !contentId) redirect(`${back}?err=${encodeURIComponent("Permintaannya nggak valid.")}`);
  const r = recordClientDecision(db(), {
    token,
    contentId,
    decision,
    author: str(fd, "author", 80),
    body: str(fd, "body", 2000),
  });
  if (!r.ok) redirect(`${back}?err=${encodeURIComponent(r.error)}#k${contentId}`);
  const msg = r.status === "disetujui" ? "Makasih, konten disetujui!" : "Catatan revisi udah dikirim ke tim.";
  redirect(`${back}?ok=${encodeURIComponent(msg)}#k${contentId}`);
}

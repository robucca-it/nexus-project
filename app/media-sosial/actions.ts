"use server";

import { redirect } from "next/navigation";
import { requireSuperAdmin, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { m } from "@/lib/i18n";
import { maySeeSocial, pairRows, refreshAllowed, savePairs, socialStatus, startSync } from "@/lib/social";

const back = (k: "ok" | "err", msg: string) => `/media-sosial?${k}=${encodeURIComponent(msg)}`;

/** Ambil ulang insight sekarang. Berjalan di latar; halaman memuat ulang sendiri sampai selesai. */
export async function refreshSocial() {
  const user = await requireUser();
  if (!maySeeSocial(user)) redirect("/");
  if (!socialStatus(db()).running) {
    if (!refreshAllowed(db())) redirect(back("ok", m("Insight sudah terbaru. Coba lagi dalam 15 menit.", "Insights are up to date. Try again in 15 minutes.")));
    if (!startSync(db())) redirect(back("err", m("Repliz belum terhubung.", "Repliz is not connected.")));
  }
  redirect("/media-sosial");
}

/** Akun dipasangkan ke klien oleh super admin; hanya akun yang dipasangkan yang diambil dan terlihat tim. */
export async function pairAccounts(fd: FormData) {
  await requireSuperAdmin();
  const conn = db();
  const pairs = pairRows(conn).flatMap((r) => {
    const v = fd.get(`akun_${r.id}`);
    return typeof v === "string" && v !== r.pair ? [{ id: r.id, pair: v }] : [];
  });
  if (!savePairs(conn, pairs)) redirect(back("err", m("Klien tidak valid.", "Invalid client.")));
  startSync(conn, { onlyNew: true });
  redirect(back("ok", m("Pasangan akun disimpan.", "Account pairing saved.")));
}

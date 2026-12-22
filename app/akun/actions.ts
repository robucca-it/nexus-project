"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireSuperAdmin, requireUser, startSession } from "@/lib/auth";
import { verifyPassword } from "@/lib/password";
import { setPassword } from "@/lib/users";
import { removeAvatar, saveAvatar } from "@/lib/avatars";
import { newLinkCode, soraNumber, unlink, waEnabled } from "@/lib/whatsapp";
import { logoutWa, startWa, stopWa } from "@/lib/waProcess";

const back = (k: "ok" | "err", m: string) => `/akun?${k}=${encodeURIComponent(m)}`;

export async function changeOwnPassword(fd: FormData) {
  const user = await requireUser();
  const current = fd.get("current");
  const next = fd.get("password");
  const again = fd.get("password2");
  if (typeof current !== "string" || typeof next !== "string" || next !== again) redirect(back("err", "Password barunya nggak sama."));
  const hash = db().prepare("SELECT password_hash FROM users WHERE id=?").pluck().get(user.id) as string;
  if (!(await verifyPassword(current, hash))) redirect(back("err", "Password sekarang salah."));
  const r = setPassword(db(), user.id, next);
  if (!r.ok) redirect(back("err", r.error));
  // Sesi lain (perangkat lain) keluar; sesi ini diperbarui supaya tetap masuk.
  await startSession(user.id);
  redirect(back("ok", "Password diganti."));
}

export async function uploadAvatar(fd: FormData) {
  const user = await requireUser();
  const f = fd.get("photo");
  if (!(f instanceof File)) redirect(back("err", "Pilih gambarnya dulu."));
  const r = saveAvatar(db(), user.id, new Uint8Array(await f.arrayBuffer()));
  if (!r.ok) redirect(back("err", r.error));
  revalidatePath("/", "layout");
  redirect(back("ok", "Foto profil diganti."));
}

export async function deleteAvatar() {
  const user = await requireUser();
  removeAvatar(db(), user.id);
  revalidatePath("/", "layout");
  redirect(back("ok", "Foto profil dihapus."));
}

export async function makeWaCode() {
  const user = await requireUser();
  if (!waEnabled(db()) || !soraNumber(db())) redirect(back("err", "WhatsApp Sora belum aktif."));
  newLinkCode(db(), user.id);
  redirect(back("ok", "Kode dibuat."));
}

export async function unlinkWa() {
  const user = await requireUser();
  unlink(db(), user.id);
  redirect(back("ok", "WhatsApp diputus."));
}

// Jembatan WhatsApp Sora: hanya super admin (scan QR = menentukan nomor yang jadi Sora).
export async function startWaBridge() {
  const user = await requireSuperAdmin();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const local = !host || /^(localhost|127\.0\.0\.1)(:|$)/.test(host);
  startWa(db(), user.id, host ? `${local ? "http" : "https"}://${host}` : null);
  redirect("/akun?ok=" + encodeURIComponent("WhatsApp Sora dinyalakan."));
}

export async function stopWaBridge() {
  const user = await requireSuperAdmin();
  stopWa(db(), user.id);
  redirect(back("ok", "WhatsApp Sora dimatikan."));
}

export async function logoutWaNumber() {
  await requireSuperAdmin();
  logoutWa(db());
  redirect(back("ok", "Nomor Sora dilepas."));
}

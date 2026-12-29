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
import { parseKey } from "@/lib/repliz";
import { connectRepliz, disconnectRepliz } from "@/lib/social";
import { m, plural } from "@/lib/i18n";

const back = (k: "ok" | "err", m: string) => `/akun?${k}=${encodeURIComponent(m)}`;

export async function changeOwnPassword(fd: FormData) {
  const user = await requireUser();
  const current = fd.get("current");
  const next = fd.get("password");
  const again = fd.get("password2");
  if (typeof current !== "string" || typeof next !== "string" || next !== again) redirect(back("err", m("Konfirmasi kata sandi tidak cocok.", "The passwords do not match.")));
  const hash = db().prepare("SELECT password_hash FROM users WHERE id=?").pluck().get(user.id) as string;
  if (!(await verifyPassword(current, hash))) redirect(back("err", m("Kata sandi saat ini salah.", "Current password is incorrect.")));
  const r = setPassword(db(), user.id, next);
  if (!r.ok) redirect(back("err", r.error));
  // Sesi lain (perangkat lain) keluar; sesi ini diperbarui supaya tetap masuk.
  await startSession(user.id);
  redirect(back("ok", m("Kata sandi berhasil diubah.", "Password updated.")));
}

export async function uploadAvatar(fd: FormData) {
  const user = await requireUser();
  const f = fd.get("photo");
  if (!(f instanceof File)) redirect(back("err", m("Pilih gambar terlebih dahulu.", "Select an image first.")));
  const r = saveAvatar(db(), user.id, new Uint8Array(await f.arrayBuffer()));
  if (!r.ok) redirect(back("err", r.error));
  revalidatePath("/", "layout");
  redirect(back("ok", m("Foto profil diperbarui.", "Profile photo updated.")));
}

export async function deleteAvatar() {
  const user = await requireUser();
  removeAvatar(db(), user.id);
  revalidatePath("/", "layout");
  redirect(back("ok", m("Foto profil dihapus.", "Profile photo removed.")));
}

export async function makeWaCode() {
  const user = await requireUser();
  if (!waEnabled(db()) || !soraNumber(db())) redirect(back("err", m("WhatsApp Sora belum aktif.", "Sora on WhatsApp is not active.")));
  newLinkCode(db(), user.id);
  redirect(back("ok", m("Kode dibuat.", "Code generated.")));
}

export async function unlinkWa() {
  const user = await requireUser();
  unlink(db(), user.id);
  redirect(back("ok", m("WhatsApp telah diputuskan.", "WhatsApp disconnected.")));
}

// Jembatan WhatsApp Sora: hanya super admin (scan QR = menentukan nomor yang jadi Sora).
export async function startWaBridge() {
  const user = await requireSuperAdmin();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const local = !host || /^(localhost|127\.0\.0\.1)(:|$)/.test(host);
  startWa(db(), user.id, host ? `${local ? "http" : "https"}://${host}` : null);
  redirect("/akun?ok=" + encodeURIComponent(m("WhatsApp Sora diaktifkan.", "Sora on WhatsApp enabled.")));
}

export async function stopWaBridge() {
  const user = await requireSuperAdmin();
  stopWa(db(), user.id);
  redirect(back("ok", m("WhatsApp Sora dinonaktifkan.", "Sora on WhatsApp disabled.")));
}

export async function logoutWaNumber() {
  await requireSuperAdmin();
  logoutWa(db());
  redirect(back("ok", m("Nomor Sora telah dilepas.", "Sora's number unlinked.")));
}

// Repliz (media sosial): hanya super admin. Kuncinya bisa mengunggah ke semua akun yang tersambung di sana.
export async function saveReplizKey(fd: FormData) {
  const user = await requireSuperAdmin();
  const key = parseKey(fd.get("access"), fd.get("secret"));
  if (!key) redirect(back("err", m("Isi Access Key dan Secret Key dari Repliz.", "Enter the Access Key and Secret Key from Repliz.")));
  const r = await connectRepliz(db(), key, user.id);
  if (!r.ok) redirect(back("err", r.error));
  redirect(`/media-sosial?ok=${encodeURIComponent(m(`Repliz terhubung dengan ${r.accounts} akun.`, `Repliz connected with ${r.accounts} ${plural(r.accounts, "account")}.`))}`);
}

export async function removeReplizKey() {
  await requireSuperAdmin();
  disconnectRepliz(db());
  redirect(back("ok", m("Repliz diputuskan.", "Repliz disconnected.")));
}

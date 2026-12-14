"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser, startSession } from "@/lib/auth";
import { verifyPassword } from "@/lib/password";
import { setPassword } from "@/lib/users";
import { removeAvatar, saveAvatar } from "@/lib/avatars";

const back = (k: "ok" | "err", m: string) => `/akun?${k}=${encodeURIComponent(m)}`;

export async function changeOwnPassword(fd: FormData) {
  const user = await requireUser();
  const current = fd.get("current");
  const next = fd.get("password");
  const again = fd.get("password2");
  if (typeof current !== "string" || typeof next !== "string" || next !== again) redirect(back("err", "Password baru dan ulangannya tidak sama."));
  const hash = db().prepare("SELECT password_hash FROM users WHERE id=?").pluck().get(user.id) as string;
  if (!(await verifyPassword(current, hash))) redirect(back("err", "Password saat ini salah."));
  const r = setPassword(db(), user.id, next);
  if (!r.ok) redirect(back("err", r.error));
  // Sesi lain (perangkat lain) keluar; sesi ini diperbarui supaya tetap masuk.
  await startSession(user.id);
  redirect(back("ok", "Password diganti. Sesi di perangkat lain sudah keluar."));
}

export async function uploadAvatar(fd: FormData) {
  const user = await requireUser();
  const f = fd.get("photo");
  if (!(f instanceof File)) redirect(back("err", "Pilih gambar dulu."));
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

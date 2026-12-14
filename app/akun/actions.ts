"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser, startSession } from "@/lib/auth";
import { verifyPassword } from "@/lib/password";
import { setPassword } from "@/lib/users";
import { isAvatar } from "@/lib/avatars";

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

export async function changeAvatar(fd: FormData) {
  const user = await requireUser();
  // Tombol "Pakai bawaan" mengirim reset=1 (NULL = karakter bawaan). Selain itu hanya karakter dari daftar.
  const reset = fd.get("reset") === "1";
  const v = fd.get("avatar");
  if (!reset && !isAvatar(v)) redirect(back("err", "Pilih karakter dari daftar."));
  db().prepare("UPDATE users SET avatar=? WHERE id=?").run(reset ? null : v, user.id);
  revalidatePath("/", "layout");
  redirect(back("ok", "Foto profil diganti."));
}

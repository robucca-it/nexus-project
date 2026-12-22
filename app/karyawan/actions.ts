"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireSuperAdmin } from "@/lib/auth";
import { createUser, deleteUser, setPassword, updateUser, type UserInput } from "@/lib/users";
import { intOrNull, str } from "@/lib/util";
import { m } from "@/lib/i18n";

const q = (k: string, v: string) => `${k}=${encodeURIComponent(v)}`;

function input(fd: FormData): UserInput {
  return { name: str(fd, "name", 100), email: str(fd, "email", 200), agency: str(fd, "agency", 3), role: str(fd, "role", 10) };
}
// Password tidak di-trim: spasi adalah bagian dari password.
function pw(fd: FormData): string | null {
  const v = fd.get("password");
  return typeof v === "string" ? v : null;
}

export async function createEmployee(fd: FormData) {
  await requireSuperAdmin();
  const r = createUser(db(), input(fd), pw(fd));
  if (!r.ok) redirect(`/karyawan?${q("err", r.error)}`);
  redirect(`/karyawan?${q("ok", m("Karyawan ditambahkan. Sampaikan kata sandi awal secara langsung.", "Employee added. Share the initial password with them directly."))}`);
}

export async function updateEmployee(fd: FormData) {
  await requireSuperAdmin();
  const id = intOrNull(fd, "id");
  if (!id) redirect("/karyawan");
  const r = updateUser(db(), id, input(fd));
  redirect(`/karyawan/${id}?${r.ok ? q("ok", m("Tersimpan.", "Saved.")) : q("err", r.error)}`);
}

export async function resetEmployeePassword(fd: FormData) {
  await requireSuperAdmin();
  const id = intOrNull(fd, "id");
  if (!id) redirect("/karyawan");
  const r = setPassword(db(), id, pw(fd));
  redirect(`/karyawan/${id}?${r.ok ? q("ok", m("Kata sandi berhasil diubah.", "Password updated.")) : q("err", r.error)}`);
}

export async function deleteEmployee(fd: FormData) {
  const me = await requireSuperAdmin();
  const id = intOrNull(fd, "id");
  if (!id) redirect("/karyawan");
  if (fd.get("confirm") !== "on") redirect(`/karyawan/${id}?${q("err", m("Centang konfirmasi terlebih dahulu.", "Select the confirmation box first."))}`);
  const r = deleteUser(db(), me.id, id);
  if (!r.ok) redirect(`/karyawan/${id}?${q("err", r.error)}`);
  redirect(`/karyawan?${q("ok", m("Karyawan dihapus.", "Employee deleted."))}`);
}

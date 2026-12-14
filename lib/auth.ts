import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db.ts";
import { readSession, signSession } from "./password.ts";

const COOKIE = "narta_session";
const TTL_SEC = 60 * 60 * 24 * 7;

export type SessionUser = {
  id: number;
  name: string;
  email: string;
  agency: "NRT" | "WPB" | "ALL";
  role: "admin" | "staff";
  avatar: string | null;
};

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET belum diisi (minimal 32 karakter). Lihat .env.example");
  return s;
}

export async function startSession(userId: number) {
  (await cookies()).set(COOKIE, signSession(userId, TTL_SEC, secret()), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: TTL_SEC,
  });
}

export async function endSession() {
  (await cookies()).delete(COOKIE);
}

export async function currentUser(): Promise<SessionUser | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const s = readSession(token, secret());
  if (!s) return null;
  const row = db()
    .prepare("SELECT id, name, email, agency, role, avatar, sessions_valid_after FROM users WHERE id = ?")
    .get(s.id) as (SessionUser & { sessions_valid_after: number }) | undefined;
  // User dihapus, atau password diganti setelah sesi ini dibuat: sesi tidak berlaku.
  if (!row || s.exp - TTL_SEC < row.sessions_valid_after) return null;
  const { sessions_valid_after: _, ...user } = row;
  return user;
}

/** Super admin: melihat semua divisi dan mengelola karyawan. */
export function isSuperAdmin(u: SessionUser): boolean {
  return u.agency === "ALL" && u.role === "admin";
}

/** Untuk halaman dan action khusus super admin. */
export async function requireSuperAdmin(): Promise<SessionUser> {
  const u = await requireUser();
  if (!isSuperAdmin(u)) redirect("/");
  return u;
}

/** Wajib dipanggil di setiap halaman dan server action yang dilindungi. */
export async function requireUser(): Promise<SessionUser> {
  const u = await currentUser();
  if (!u) redirect("/login");
  return u;
}

import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db.ts";
import { signSession, verifySession } from "./password.ts";

const COOKIE = "narta_session";
const TTL_SEC = 60 * 60 * 24 * 7;

export type SessionUser = {
  id: number;
  name: string;
  email: string;
  agency: "NRT" | "WPB" | "ALL";
  role: "admin" | "staff";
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
  const id = verifySession(token, secret());
  if (!id) return null;
  const row = db().prepare("SELECT id, name, email, agency, role FROM users WHERE id = ?").get(id);
  return (row as SessionUser | undefined) ?? null;
}

/** Wajib dipanggil di setiap halaman dan server action yang dilindungi. */
export async function requireUser(): Promise<SessionUser> {
  const u = await currentUser();
  if (!u) redirect("/login");
  return u;
}

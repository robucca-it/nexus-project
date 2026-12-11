import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { supabase } from "./supabase/server.ts";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  agency: "NRT" | "WPB" | "ALL";
  role: "admin" | "staff";
};

/**
 * Pengguna saat ini: token diverifikasi (getClaims) lalu dicocokkan dengan public.profiles.
 * Akun Supabase tanpa baris profil BUKAN anggota tim dan dianggap tidak login.
 */
export const currentUser = cache(async (): Promise<SessionUser | null> => {
  const sb = await supabase();
  const { data } = await sb.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) return null;
  const { data: profile } = await sb.from("profiles").select("id, name, agency, role").eq("id", claims.sub).maybeSingle();
  if (!profile) return null;
  return { ...(profile as Omit<SessionUser, "email">), email: String(claims.email ?? "") };
});

/** Wajib dipanggil di setiap halaman dan server action yang dilindungi. */
export async function requireUser(): Promise<SessionUser> {
  const u = await currentUser();
  if (!u) redirect("/login");
  return u;
}

import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { supabaseEnv } from "./env.ts";

/** Klien per-permintaan (jangan di-cache global): membawa sesi pengguna sehingga RLS berlaku. */
export async function supabase() {
  const jar = await cookies();
  const { url, key } = supabaseEnv();
  return createServerClient(url, key, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll(list) {
        try {
          for (const { name, value, options } of list) jar.set(name, value, options);
        } catch {
          // Dipanggil dari Server Component (cookie read-only): refresh sesi ditangani proxy.ts.
        }
      },
    },
  });
}

export type Sb = Awaited<ReturnType<typeof supabase>>;

/** Lempar error untuk kegagalan query yang tidak diharapkan (RLS/jaringan); pesan asli hanya ke log server. */
export function must<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) {
    console.error("[supabase]", res.error.message);
    throw new Error("Gagal mengakses database.");
  }
  return res.data;
}

/** Seperti must(), tetapi untuk query yang pasti mengembalikan data (daftar atau insert().single()). */
export function got<T>(res: { data: T; error: { message: string } | null }): NonNullable<T> {
  const data = must(res);
  if (data == null) throw new Error("Gagal mengakses database.");
  return data as NonNullable<T>;
}

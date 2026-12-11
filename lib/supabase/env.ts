// Kunci yang boleh ada di sisi server saja vs publik dipisah jelas:
//  - NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publik, aman terlihat (keamanan dijaga RLS).
//  - SUPABASE_SECRET_KEY: melewati RLS. Hanya untuk scripts/seed.ts. JANGAN diset di Vercel.
export function supabaseEnv(): { url: string; key: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY belum diisi. Lihat .env.example");
  }
  return { url, key };
}

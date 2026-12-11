// Buat akun tim (Supabase Auth + baris di public.profiles). Pemakaian:
//   SEED_USERS="Dio:dio@contoh.id:ALL:admin,Devina:devina@contoh.id:NRT:staff" npm run seed
// Butuh NEXT_PUBLIC_SUPABASE_URL dan SUPABASE_SECRET_KEY (service role) di environment/.env.local.
// SUPABASE_SECRET_KEY melewati RLS: jalankan hanya di laptop admin, JANGAN set di Vercel.
// Password acak dicetak sekali ke terminal; minta tiap orang menggantinya.
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const spec = process.env.SEED_USERS;
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;
if (!spec || !url || !secret) {
  console.error('Isi SEED_USERS (mis. "Dio:dio@contoh.id:ALL:admin"), NEXT_PUBLIC_SUPABASE_URL, dan SUPABASE_SECRET_KEY.');
  process.exit(1);
}
const admin = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });

for (const entry of spec.split(",")) {
  const [name, email, agency, role] = entry.split(":").map((s) => s.trim());
  if (!name || !email || !["NRT", "WPB", "ALL"].includes(agency) || !["admin", "staff"].includes(role)) {
    console.error(`Format salah: ${entry}`);
    process.exit(1);
  }
  const password = crypto.randomBytes(12).toString("base64url");
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) {
    console.error(`${email}: ${created.error.message} (dilewati)`);
    continue;
  }
  const prof = await admin.from("profiles").insert({ id: created.data.user.id, name, agency, role });
  if (prof.error) {
    await admin.auth.admin.deleteUser(created.data.user.id); // batalkan agar tidak ada akun tanpa profil
    console.error(`${email}: gagal membuat profil: ${prof.error.message}`);
    continue;
  }
  console.log(`${email}  password: ${password}`);
}

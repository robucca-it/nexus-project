// Buat akun awal. Pemakaian:
//   SEED_USERS="Dio:dio@contoh.id:ALL:admin,Devina:devina@contoh.id:NRT:staff" npm run seed
// Password acak dicetak sekali ke terminal; minta tiap orang menggantinya (fitur ganti password belum ada di MVP).
import crypto from "node:crypto";
import { openDb } from "../lib/db.ts";
import { hashPassword } from "../lib/password.ts";

const spec = process.env.SEED_USERS;
if (!spec) {
  console.error('Isi SEED_USERS, mis. SEED_USERS="Dio:dio@contoh.id:ALL:admin"');
  process.exit(1);
}
const db = openDb(process.env.DATABASE_PATH ?? "./data/narta-ops.db");
const ins = db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING");
for (const entry of spec.split(",")) {
  const [name, email, agency, role] = entry.split(":").map((s) => s.trim());
  if (!name || !email || !["NRT", "WPB", "ALL"].includes(agency) || !["admin", "staff"].includes(role)) {
    console.error(`Format salah: ${entry}`);
    process.exit(1);
  }
  const password = crypto.randomBytes(9).toString("base64url");
  const r = ins.run(name, email, hashPassword(password), agency, role);
  console.log(r.changes ? `${email}  password: ${password}` : `${email} sudah ada, dilewati`);
}

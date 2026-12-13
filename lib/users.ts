// Kelola karyawan (akun login). Tidak bergantung pada Next.js supaya bisa diuji langsung.
import type { DB } from "./db.ts";
import { hashPassword } from "./password.ts";

export const USER_AGENCIES = { ALL: "Semua divisi", NRT: "Studio Narta", WPB: "WP Build" } as const;
export const USER_ROLES = { admin: "Admin", staff: "Staf" } as const;
export type UserAgency = keyof typeof USER_AGENCIES;
export type UserRole = keyof typeof USER_ROLES;

export type UserInput = { name: string | null; email: string | null; agency: string | null; role: string | null };
type Clean = { name: string; email: string; agency: UserAgency; role: UserRole };
export type Result = { ok: true; id: number } | { ok: false; error: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const has = (o: object, k: unknown): boolean => typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k);

function clean(i: UserInput): Clean | string {
  const name = i.name?.trim().slice(0, 100);
  const email = i.email?.trim().toLowerCase().slice(0, 200);
  if (!name) return "Nama wajib diisi.";
  if (!email || !EMAIL_RE.test(email)) return "Email tidak valid.";
  if (!has(USER_AGENCIES, i.agency)) return "Pilih divisi.";
  if (!has(USER_ROLES, i.role)) return "Pilih peran.";
  return { name, email, agency: i.agency as UserAgency, role: i.role as UserRole };
}

function passwordError(pw: string | null): string | null {
  if (!pw || pw.length < 10) return "Password minimal 10 karakter.";
  if (pw.length > 200) return "Password terlalu panjang.";
  return null;
}

const isUniqueError = (e: unknown) => e instanceof Error && /UNIQUE/.test(e.message);

/** Jumlah super admin (divisi ALL + peran admin) selain user `exceptId`. */
function otherSuperAdmins(conn: DB, exceptId: number): number {
  return conn.prepare("SELECT COUNT(*) FROM users WHERE agency='ALL' AND role='admin' AND id<>?").pluck().get(exceptId) as number;
}
function isSuper(conn: DB, id: number): boolean {
  return !!conn.prepare("SELECT 1 FROM users WHERE id=? AND agency='ALL' AND role='admin'").get(id);
}

export function createUser(conn: DB, input: UserInput, password: string | null): Result {
  const c = clean(input);
  if (typeof c === "string") return { ok: false, error: c };
  const pe = passwordError(password);
  if (pe) return { ok: false, error: pe };
  try {
    const info = conn
      .prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, ?, ?, ?)")
      .run(c.name, c.email, hashPassword(password!), c.agency, c.role);
    return { ok: true, id: Number(info.lastInsertRowid) };
  } catch (e) {
    if (isUniqueError(e)) return { ok: false, error: "Email sudah dipakai karyawan lain." };
    throw e;
  }
}

export function updateUser(conn: DB, id: number, input: UserInput): Result {
  const c = clean(input);
  if (typeof c === "string") return { ok: false, error: c };
  const tx = conn.transaction((): Result => {
    if (!conn.prepare("SELECT 1 FROM users WHERE id=?").get(id)) return { ok: false, error: "Karyawan tidak ditemukan." };
    const staysSuper = c.agency === "ALL" && c.role === "admin";
    if (isSuper(conn, id) && !staysSuper && otherSuperAdmins(conn, id) === 0)
      return { ok: false, error: "Harus ada minimal satu super admin (Semua divisi + Admin)." };
    try {
      conn.prepare("UPDATE users SET name=?, email=?, agency=?, role=? WHERE id=?").run(c.name, c.email, c.agency, c.role, id);
    } catch (e) {
      if (isUniqueError(e)) return { ok: false, error: "Email sudah dipakai karyawan lain." };
      throw e;
    }
    return { ok: true, id };
  });
  return tx.immediate();
}

/**
 * Hapus karyawan. Lead yang dia pegang menjadi tanpa pemilik; tugas menjadi tanpa PIC
 * (ON DELETE SET NULL); riwayat AI dan link pratinjau tetap ada tanpa nama pembuat.
 * Sesi yang masih terbuka langsung tidak berlaku karena user-nya tidak ada lagi.
 */
export function deleteUser(conn: DB, actorId: number, id: number): Result {
  if (actorId === id) return { ok: false, error: "Anda tidak bisa menghapus akun sendiri." };
  const tx = conn.transaction((): Result => {
    if (!conn.prepare("SELECT 1 FROM users WHERE id=?").get(id)) return { ok: false, error: "Karyawan tidak ditemukan." };
    if (isSuper(conn, id) && otherSuperAdmins(conn, id) === 0)
      return { ok: false, error: "Harus ada minimal satu super admin (Semua divisi + Admin)." };
    conn.prepare("UPDATE leads SET owner_id=NULL WHERE owner_id=?").run(id);
    conn.prepare("DELETE FROM users WHERE id=?").run(id);
    return { ok: true, id };
  });
  return tx.immediate();
}

/** Ganti password dan putus semua sesi lama user itu. */
export function setPassword(conn: DB, id: number, password: string | null, now = Date.now()): Result {
  const pe = passwordError(password);
  if (pe) return { ok: false, error: pe };
  const r = conn
    .prepare("UPDATE users SET password_hash=?, sessions_valid_after=? WHERE id=?")
    .run(hashPassword(password!), Math.floor(now / 1000), id);
  return r.changes ? { ok: true, id } : { ok: false, error: "Karyawan tidak ditemukan." };
}

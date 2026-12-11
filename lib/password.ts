import crypto from "node:crypto";

// scrypt bawaan Node: tanpa dependensi tambahan.
export function hashPassword(password: string): string {
  if (password.length < 10) throw new Error("Password minimal 10 karakter");
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return ["scrypt", salt.toString("base64"), hash.toString("base64")].join("$");
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, saltB64, hashB64] = stored.split("$");
  if (alg !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, "base64"), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

// Token sesi: "<userId>.<expiresEpochSec>.<hmac>". Stateless, ditandatangani HMAC-SHA256.
export function signSession(userId: number, ttlSec: number, secret: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + ttlSec;
  const payload = `${userId}.${exp}`;
  const mac = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${mac}`;
}

export function verifySession(token: string, secret: string, now = Date.now()): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [uid, exp, mac] = parts;
  const expected = crypto.createHmac("sha256", secret).update(`${uid}.${exp}`).digest("base64url");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  if (Number(exp) * 1000 < now) return null;
  const id = Number(uid);
  return Number.isInteger(id) && id > 0 ? id : null;
}

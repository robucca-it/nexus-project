// Menjalankan jembatan WhatsApp Sora (wa-bridge/bridge.ts) sebagai proses anak app Next.js.
// Dinyalakan super admin dari halaman Akun (scan QR), dan dinyalakan lagi otomatis saat server mulai
// (instrumentation.ts) selama pengaturan wa_enabled = 1. Tidak butuh layanan atau langkah apa pun di server.
//
// Proses anak berbicara lewat IPC (tanpa port, tanpa token):
//   anak -> app: {t:"qr", qr} | {t:"open", me} | {t:"close"} | {t:"logout"} | {t:"msg", id, jid, alt, text}
//   app -> anak: {t:"ack", id} | {t:"reply", id, text} | {t:"logout"}
// Isi pesan tidak dicatat ke log.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { db, setSetting, type DB } from "./db.ts";
import { WA_KEYS, waEnabled } from "./whatsapp.ts";
import { answerWhatsApp } from "./waAnswer.ts";

export type WaState = "mati" | "menyambung" | "qr" | "tersambung" | "galat";
export type WaStatus = { state: WaState; qr: string | null; me: string | null; error: string | null };

type Proc = WaStatus & { child: ChildProcess | null; retry: NodeJS.Timeout | null; fails: number; startedAt: number; unscanned: number };
const MAX_UNSCANNED_QR = 5; // putaran QR (tiap putaran beberapa menit) tanpa di-scan sebelum dimatikan sendiri
const p: Proc = ((globalThis as { __soraWaProc?: Proc }).__soraWaProc ??= {
  state: "mati", qr: null, me: null, error: null, child: null, retry: null, fails: 0, startedAt: 0, unscanned: 0,
});

const BRIDGE_DIR = () => path.join(/*turbopackIgnore: true*/ process.cwd(), "wa-bridge");
/** Sesi WhatsApp disimpan di samping database (di luar folder kode, jadi aman saat deploy). */
export const waAuthDir = () =>
  path.join(path.dirname(path.resolve(/*turbopackIgnore: true*/ process.env.DATABASE_PATH ?? "./data/narta-ops.db")), "wa-auth");

export function waStatus(): WaStatus {
  return { state: p.state, qr: p.qr, me: p.me, error: p.error };
}

/** Nyalakan jembatan. baseUrl = alamat app untuk tautan di balasan WA. */
export function startWa(conn: DB, userId: number | null, baseUrl: string | null) {
  setSetting(conn, WA_KEYS.enabled, "1", userId);
  if (baseUrl) setSetting(conn, WA_KEYS.baseUrl, baseUrl, userId);
  p.fails = 0;
  p.unscanned = 0;
  launch();
}

/** Matikan jembatan. Sesi tetap tersimpan, jadi menyalakan lagi tidak perlu scan ulang. */
export function stopWa(conn: DB, userId: number) {
  setSetting(conn, WA_KEYS.enabled, "0", userId);
  if (p.retry) clearTimeout(p.retry);
  p.retry = null;
  p.child?.kill("SIGTERM");
  p.child = null;
  Object.assign(p, { state: "mati", qr: null, error: null });
}

/** Lepas nomor Sora (logout dari WhatsApp, sesi dihapus). Jembatan menyala lagi dengan QR baru. */
export function logoutWa(conn: DB) {
  setSetting(conn, WA_KEYS.number, "");
  if (p.child?.connected) p.child.send({ t: "logout" });
  else rmSync(waAuthDir(), { recursive: true, force: true });
  Object.assign(p, { me: null });
}

/** Dipanggil saat server mulai. */
export function resumeWa() {
  if (waEnabled(db())) launch();
}

function launch() {
  if (p.child) return;
  if (p.retry) clearTimeout(p.retry);
  p.retry = null;
  const dir = BRIDGE_DIR();
  if (!existsSync(path.join(dir, "node_modules", "baileys"))) {
    Object.assign(p, { state: "galat", error: "Paket jembatan belum terpasang. Jalankan npm ci lalu coba lagi." });
    return;
  }
  Object.assign(p, { state: "menyambung", qr: null, error: null, startedAt: Date.now() });
  const child = spawn(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "bridge.ts"], {
    cwd: dir,
    // Hanya yang dibutuhkan: proses anak tidak mewarisi rahasia app (kunci API, SESSION_SECRET).
    env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TZ: "Asia/Jakarta", WA_AUTH_DIR: waAuthDir() },
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  p.child = child;
  child.on("message", (m) => void onMessage(child, m as Msg));
  child.on("error", (e) => console.error("[wa] gagal menjalankan jembatan:", e.message));
  child.on("exit", (code, signal) => {
    if (p.child !== child) return; // sudah dimatikan atau diganti
    p.child = null;
    if (!waEnabled(db())) return;
    if (p.state === "qr" && ++p.unscanned >= MAX_UNSCANNED_QR) {
      setSetting(db(), WA_KEYS.enabled, "0");
      Object.assign(p, { state: "mati", qr: null, error: "QR nggak di-scan, jadi dimatikan. Nyalakan lagi kalau mau coba." });
      return;
    }
    // Mati cepat berulang kali = ada masalah: tunggu makin lama (maks 5 menit).
    const quick = Date.now() - p.startedAt < 60_000;
    p.fails = quick ? p.fails + 1 : 0;
    const delay = code === 0 && !quick ? 2_000 : Math.min(10_000 * 2 ** Math.max(0, p.fails - 1), 300_000);
    if (code === 0) Object.assign(p, { state: "menyambung", qr: null });
    else Object.assign(p, { state: "galat", qr: null, error: `Jembatan berhenti (${signal ?? code}). Dicoba lagi otomatis.` });
    p.retry = setTimeout(launch, delay);
    p.retry.unref();
  });
}

type Msg =
  | { t: "qr"; qr: string }
  | { t: "open"; me: string }
  | { t: "close" }
  | { t: "logout" }
  | { t: "msg"; id: string; jid: string; alt: string | null; text: string | null };

async function onMessage(child: ChildProcess, m: Msg) {
  if (m.t === "qr") Object.assign(p, { state: "qr", qr: m.qr, error: null });
  else if (m.t === "open") {
    const num = /^(\d+)/.exec(m.me)?.[1] ?? null;
    Object.assign(p, { state: "tersambung", qr: null, me: num ? `+${num}` : m.me, error: null, fails: 0, unscanned: 0 });
    if (num) setSetting(db(), WA_KEYS.number, num);
  } else if (m.t === "close") {
    if (p.state !== "qr") Object.assign(p, { state: "menyambung" });
  } else if (m.t === "logout") {
    setSetting(db(), WA_KEYS.number, "");
    Object.assign(p, { state: "menyambung", qr: null, me: null });
  } else if (m.t === "msg") {
    let text: string | null;
    try {
      text = await answerWhatsApp(db(), { jid: m.jid, alt: m.alt, text: m.text }, () => {
        if (child.connected) child.send({ t: "ack", id: m.id });
      });
    } catch (e) {
      console.error("[wa]", e);
      text = "Sora gagal jawab. Coba tanya lagi.";
    }
    if (child.connected) child.send({ t: "reply", id: m.id, text });
  }
}

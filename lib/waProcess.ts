// Menjalankan jembatan WhatsApp Sora (wa-bridge/bridge.ts) sebagai proses anak app Next.js.
// Dinyalakan super admin dari halaman Akun (scan QR), dan dinyalakan lagi otomatis saat server mulai
// (instrumentation.ts) selama pengaturan wa_enabled = 1. Tidak butuh layanan atau langkah apa pun di server.
//
// Proses anak berbicara lewat IPC (tanpa port, tanpa token):
//   anak -> app: {t:"qr", qr} | {t:"open", me} | {t:"close"} | {t:"logout"} | {t:"msg", id, jid, alt, group, text, file}
//                {t:"file", id, b64} (setelah ack, bila file bisa dibaca) | {t:"sent", id, ok}
//   app -> anak: {t:"ack", id} | {t:"reply", id, text, files: [{name, b64}], photos: [{title, b64}]} | {t:"logout"}
//                {t:"send", id, jid, text, mention, media} (gambar/video yang selesai dibuat, lib/waMedia.ts)
// Isi pesan tidak dicatat ke log.
import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { db, setSetting, type DB } from "./db.ts";
import { WA_KEYS, waBaseUrl, waEnabled } from "./whatsapp.ts";
import { mediaProvider } from "./mediaProvider.ts";
import { objectStore } from "./storage.ts";
import { deliverWaMedia, hasWaMedia, type WaSend } from "./waMedia.ts";
import { answerWhatsApp, type WaFile, type WaReply } from "./waAnswer.ts";
import { m } from "./i18n.ts";

export type WaState = "mati" | "menyambung" | "qr" | "tersambung" | "galat";
export type WaStatus = { state: WaState; qr: string | null; me: string | null; error: string | null };

type Proc = WaStatus & { child: ChildProcess | null; retry: NodeJS.Timeout | null; fails: number; startedAt: number; unscanned: number; /** Jawaban jembatan yang ditunggu (file masuk, bukti kirim), per id. */ waiting: Map<string, (v: unknown) => void>; mediaTimer: NodeJS.Timeout | null; mediaBusy: boolean };
const MAX_UNSCANNED_QR = 5; // putaran QR (tiap putaran beberapa menit) tanpa di-scan sebelum dimatikan sendiri
const p: Proc = ((globalThis as { __soraWaProc?: Proc }).__soraWaProc ??= {
  state: "mati", qr: null, me: null, error: null, child: null, retry: null, fails: 0, startedAt: 0, unscanned: 0, waiting: new Map(), mediaTimer: null, mediaBusy: false,
});

const MEDIA_EVERY_MS = 5_000;
const FILE_TIMEOUT_MS = 60_000;
const SEND_TIMEOUT_MS = 180_000;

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

/** Tunggu jawaban jembatan untuk satu id; null bila terlalu lama atau jembatannya mati. */
function waitFor(id: string, ms: number): Promise<unknown> {
  return new Promise((resolve) => {
    const done = (v: unknown) => {
      clearTimeout(timer);
      p.waiting.delete(id);
      resolve(v);
    };
    const timer = setTimeout(() => done(null), ms);
    p.waiting.set(id, done);
  });
}

const sendWa: WaSend = async (jid, msg) => {
  const child = p.child;
  if (!child?.connected) return false;
  const id = randomUUID();
  const sent = waitFor(id, SEND_TIMEOUT_MS);
  child.send({ t: "send", id, jid, ...msg });
  return (await sent) === true;
};

/** Media yang diminta lewat WhatsApp: tanya penyedia secara berkala (tanpa halaman terbuka) dan kirim yang selesai. */
async function mediaTick() {
  if (p.mediaBusy) return;
  p.mediaBusy = true;
  try {
    const conn = db();
    if (!hasWaMedia(conn)) return;
    const store = objectStore(), provider = mediaProvider();
    if (store && provider) await deliverWaMedia(conn, store, provider, p.state === "tersambung" ? sendWa : null, waBaseUrl(conn));
  } catch (e) {
    console.error("[wa media]", e);
  } finally {
    p.mediaBusy = false;
  }
}

function launch() {
  if (!p.mediaTimer) {
    p.mediaTimer = setInterval(() => void mediaTick(), MEDIA_EVERY_MS);
    p.mediaTimer.unref();
  }
  if (p.child) return;
  if (p.retry) clearTimeout(p.retry);
  p.retry = null;
  const dir = BRIDGE_DIR();
  if (!existsSync(path.join(dir, "node_modules", "baileys"))) {
    Object.assign(p, { state: "galat", error: m("Paket jembatan belum terpasang. Jalankan npm ci, lalu coba lagi.", "The bridge package is not installed. Run npm ci and try again.") });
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
  child.on("message", (model) => void onMessage(child, model as Msg));
  child.on("error", (e) => console.error("[wa] gagal menjalankan jembatan:", e.message));
  child.on("exit", (code, signal) => {
    for (const done of [...p.waiting.values()]) done(null);
    if (p.child !== child) return; // sudah dimatikan atau diganti
    p.child = null;
    if (!waEnabled(db())) return;
    if (p.state === "qr" && ++p.unscanned >= MAX_UNSCANNED_QR) {
      setSetting(db(), WA_KEYS.enabled, "0");
      Object.assign(p, { state: "mati", qr: null, error: m("Kode QR tidak dipindai sehingga koneksi dinonaktifkan. Aktifkan kembali untuk mencoba lagi.", "The QR code was not scanned, so the connection was disabled. Enable it again to retry.") });
      return;
    }
    // Mati cepat berulang kali = ada masalah: tunggu makin lama (maks 5 menit).
    const quick = Date.now() - p.startedAt < 60_000;
    p.fails = quick ? p.fails + 1 : 0;
    const delay = code === 0 && !quick ? 2_000 : Math.min(10_000 * 2 ** Math.max(0, p.fails - 1), 300_000);
    if (code === 0) Object.assign(p, { state: "menyambung", qr: null });
    else Object.assign(p, { state: "galat", qr: null, error: m(`Jembatan berhenti (${signal ?? code}). Sistem mencoba ulang secara otomatis.`, `The bridge stopped (${signal ?? code}). Retrying automatically.`) });
    p.retry = setTimeout(launch, delay);
    p.retry.unref();
  });
}

type Msg =
  | { t: "qr"; qr: string }
  | { t: "open"; me: string }
  | { t: "close" }
  | { t: "logout" }
  | { t: "msg"; id: string; jid: string; alt: string | null; group: string | null; text: string | null; file: { name: string | null; kind: WaFile["kind"] } | null }
  | { t: "file"; id: string; b64: string | null }
  | { t: "sent"; id: string; ok: boolean };

async function onMessage(child: ChildProcess, model: Msg) {
  if (model.t === "qr") Object.assign(p, { state: "qr", qr: model.qr, error: null });
  else if (model.t === "open") {
    const num = /^(\d+)/.exec(model.me)?.[1] ?? null;
    Object.assign(p, { state: "tersambung", qr: null, me: num ? `+${num}` : model.me, error: null, fails: 0, unscanned: 0 });
    if (num) setSetting(db(), WA_KEYS.number, num);
  } else if (model.t === "close") {
    if (p.state !== "qr") Object.assign(p, { state: "menyambung" });
  } else if (model.t === "logout") {
    setSetting(db(), WA_KEYS.number, "");
    Object.assign(p, { state: "menyambung", qr: null, me: null });
  } else if (model.t === "file") p.waiting.get(model.id)?.(model.b64);
  else if (model.t === "sent") p.waiting.get(model.id)?.(model.ok);
  else if (model.t === "msg") {
    // File baru diunduh jembatan setelah ack, jadi kiriman nomor asing tidak pernah diambil.
    let bytes: Promise<unknown> | null = null;
    let reply: WaReply | null;
    try {
      reply = await answerWhatsApp(db(), { jid: model.jid, alt: model.alt, group: model.group, text: model.text, ...(model.file ? { file: { ...model.file, fetch: async () => {
        const b64 = await bytes;
        return typeof b64 === "string" ? Buffer.from(b64, "base64") : null;
      } } } : {}) }, () => {
        if (model.file && model.file.kind !== "other") bytes = waitFor(model.id, FILE_TIMEOUT_MS);
        if (child.connected) child.send({ t: "ack", id: model.id });
      });
    } catch (e) {
      console.error("[wa]", e);
      reply = { text: "Sora gagal menjawab. Silakan coba lagi.", files: [], photos: [] };
    }
    if (child.connected) child.send({ t: "reply", id: model.id, text: reply?.text ?? null, files: (reply?.files ?? []).map((f) => ({ name: f.name, b64: f.body.toString("base64") })), photos: (reply?.photos ?? []).map((f) => ({ title: f.title, b64: f.body.toString("base64") })) });
  }
}

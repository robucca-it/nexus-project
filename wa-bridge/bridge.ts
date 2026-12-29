// Jembatan WhatsApp untuk Sora. Dijalankan app sebagai proses anak (lib/waProcess.ts), bukan layanan sendiri.
// Tersambung ke nomor khusus Sora sebagai "perangkat tertaut" (WhatsApp Web, lewat Baileys; jalur tidak resmi).
// Semua komunikasi dengan app lewat IPC: QR dan status dikirim ke app (tampil di halaman Akun super admin),
// tiap pesan teks pribadi, dan pesan grup yang men-tag Sora, diteruskan ke app dan jawabannya dikirim balik.
// Foto atau PDF di pesan itu (atau di pesan yang dibalasnya) diunduh hanya setelah app melayani pengirimnya.
// Pesan grup lain dibuang di sini: tidak diteruskan ke app, tidak ditandai dibaca.
// Jembatan tidak tahu siapa pengguna dan tidak menyimpan atau mencatat isi pesan; aturan akses ada di app.
//
// Lingkungan: WA_AUTH_DIR = folder sesi WhatsApp (diisi app).
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import {
  Browsers,
  DisconnectReason,
  defaultReconnectPolicy,
  downloadMediaMessage,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isLidUser,
  isPnUser,
  makeWASocket,
  normalizeMessageContent,
  useMultiFileAuthState,
  type WAMessage,
} from "baileys";
import { taggedText } from "./mention.ts";

const AUTH_DIR = process.env.WA_AUTH_DIR ?? "";
const STALE_SEC = 6 * 3600; // pesan lebih tua dari ini (mis. saat server mati lama) tidak dijawab
const REPLY_TIMEOUT_MS = 600_000; // memeriksa file bisa beberapa menit
const MAX_FILE_BYTES = 15 * 1024 * 1024;

type Attached = { msg: WAMessage; name: string | null; kind: "image" | "pdf" | "other" };
type ToApp =
  | { t: "qr"; qr: string }
  | { t: "open"; me: string }
  | { t: "close" }
  | { t: "logout" }
  | { t: "msg"; id: string; jid: string; alt: string | null; group: string | null; text: string | null; file: { name: string | null; kind: Attached["kind"] } | null }
  | { t: "file"; id: string; b64: string | null }
  | { t: "sent"; id: string; ok: boolean };
type Reply = { text: string | null; files: { name: string; b64: string }[]; photos: { title: string; b64: string }[] };
type Send = { jid: string; text: string; mention: string | null; media: { kind: "image" | "video"; url: string; mime: string } | null };
type FromApp = { t: "ack"; id: string } | ({ t: "reply"; id: string } & Reply) | ({ t: "send"; id: string } & Send) | { t: "logout" };

if (!process.send || !AUTH_DIR) {
  console.error("Jembatan WA hanya dijalankan oleh app (lib/waProcess.ts).");
  process.exit(1);
}
const toApp = (m: ToApp) => {
  if (process.connected) process.send!(m);
};
// App mati atau restart: jembatan ikut berhenti, nanti dinyalakan lagi oleh app.
process.on("disconnect", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
process.on("unhandledRejection", (e) => console.error("[wa] galat:", e instanceof Error ? e.message : e));

// Logger Baileys: hanya peringatan dan galat, tanpa isi pesan.
type Lg = { level: string; child: () => Lg; trace: () => void; debug: () => void; info: () => void; warn: (...a: unknown[]) => void; error: (...a: unknown[]) => void };
const logger: Lg = {
  level: "warn",
  child: () => logger,
  trace: () => {},
  debug: () => {},
  info: () => {},
  warn: (o: unknown, m?: unknown) => console.warn("[wa/baileys]", typeof m === "string" ? m : "", o instanceof Error ? o.message : ""),
  error: (o: unknown, m?: unknown) => console.error("[wa/baileys]", typeof m === "string" ? m : "", o instanceof Error ? o.message : ""),
};

const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
const sock = makeWASocket({
  auth: state,
  logger,
  autoConnect: false, // socket mengurus sambungan ulang sendiri
  browser: Browsers.ubuntu("Sora"),
  markOnlineOnConnect: false, // notifikasi tetap masuk ke HP Sora
  syncFullHistory: false,
  shouldIgnoreJid: (jid) => Boolean(isJidBroadcast(jid) || isJidNewsletter(jid)),
});

let forgetting = false;
async function forgetSession(reason: string) {
  if (forgetting) return;
  forgetting = true;
  console.log("[wa]", reason);
  await rm(AUTH_DIR, { recursive: true, force: true }).catch(() => {});
  toApp({ t: "logout" });
  setTimeout(() => process.exit(0), 200); // beri waktu pesan IPC terkirim
}

let sawQr = false;
sock.ev.on("creds.update", saveCreds);
sock.ev.on("connection.update", (u) => {
  if (u.qr) {
    sawQr = true;
    toApp({ t: "qr", qr: u.qr });
  }
  if (u.connection === "open") toApp({ t: "open", me: sock.user?.id ?? "" });
  if (u.connection === "close") {
    const error = u.lastDisconnect?.error;
    const code = (error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
    // Perangkat dilepas dari HP Sora: sesi dihapus, app menyalakan lagi dengan QR baru.
    if (code === DisconnectReason.loggedOut) return void forgetSession("Logout dari HP Sora. Sesi dihapus.");
    toApp({ t: "close" });
    // Socket tidak akan menyambung sendiri (mis. QR kedaluwarsa): berhenti supaya app menyalakan yang baru.
    const retry = defaultReconnectPolicy({ error, statusCode: code, initiatedBy: u.lastDisconnect?.initiatedBy ?? "server", attempt: 1, isLoggedIn: Boolean(state.creds.me) });
    if (retry === false && !forgetting) {
      console.log("[wa] sambungan berhenti", code ?? "?");
      setTimeout(() => process.exit(sawQr ? 0 : 1), 200);
    }
  }
});

function textOf(m: WAMessage): string | null {
  const c = normalizeMessageContent(m.message);
  return c?.conversation ?? c?.extendedTextMessage?.text ?? c?.imageMessage?.caption ?? c?.videoMessage?.caption ?? c?.documentMessage?.caption ?? null;
}

function contextOf(m: WAMessage) {
  const c = normalizeMessageContent(m.message);
  return (c?.extendedTextMessage ?? c?.imageMessage ?? c?.videoMessage ?? c?.documentMessage)?.contextInfo;
}

/** Foto atau dokumen di pesan ini, atau di pesan yang dibalasnya. "other" = jenis yang tidak bisa dibaca Sora (tidak diunduh). */
function fileOf(m: WAMessage): Attached | null {
  for (const message of [m.message, contextOf(m)?.quotedMessage]) {
    const c = normalizeMessageContent(message);
    const msg = { key: m.key, message };
    if (c?.imageMessage) return { msg, name: null, kind: "image" };
    const d = c?.documentMessage;
    if (!d) continue;
    const name = d.fileName ?? null;
    const mime = d.mimetype ?? "";
    // Sebagian HP mengirim PDF tanpa jenis yang benar; isinya tetap diperiksa app.
    return { msg, name, kind: /^image\/(jpeg|png|webp)/.test(mime) ? "image" : mime.startsWith("application/pdf") || /\.pdf$/i.test(name ?? "") ? "pdf" : "other" };
  }
  return null;
}

async function download(msg: WAMessage): Promise<string | null> {
  const c = normalizeMessageContent(msg.message);
  if (Number((c?.imageMessage ?? c?.documentMessage)?.fileLength ?? 0) > MAX_FILE_BYTES) return null;
  try {
    const b = await downloadMediaMessage(msg, "buffer", {}, { logger, reuploadRequest: sock.updateMediaMessage });
    return b.byteLength > MAX_FILE_BYTES ? null : b.toString("base64");
  } catch (e) {
    console.error("[wa] gagal mengunduh file:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Kirim pesan yang diminta app. Media dialirkan Baileys langsung dari URL sementara penyimpanan. */
async function deliver(id: string, m: Send) {
  let ok = true;
  try {
    const { kind, url, mime } = m.media ?? {};
    const mentions = m.mention ? [m.mention] : [];
    await sock.sendMessage(m.jid, kind === "image" ? { image: { url: url! }, mimetype: mime, caption: m.text, mentions } : kind === "video" ? { video: { url: url! }, mimetype: mime, caption: m.text, mentions } : { text: m.text, mentions });
  } catch (e) {
    ok = false;
    console.error("[wa] gagal mengirim media:", e instanceof Error ? e.message : e);
  }
  toApp({ t: "sent", id, ok });
}

// Pesan yang sedang ditunggu dari app, per id.
const pending = new Map<string, { accept: () => void; done: (r: Reply) => void }>();
process.on("message", (raw) => {
  const m = raw as FromApp;
  if (m.t === "ack") {
    pending.get(m.id)?.accept();
  } else if (m.t === "reply") {
    pending.get(m.id)?.done({ text: m.text, files: m.files, photos: m.photos });
    pending.delete(m.id);
  } else if (m.t === "send") {
    void deliver(m.id, m);
  } else if (m.t === "logout") {
    void sock.logout().catch(() => {}).finally(() => forgetSession("Nomor Sora dilepas dari halaman Akun."));
  }
});

function ask(jid: string, alt: string | null, group: string | null, text: string | null, file: Attached | null, accept: () => void): Promise<Reply> {
  const id = randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve({ text: "Sora terlalu lama menjawab. Silakan coba lagi.", files: [], photos: [] });
    }, REPLY_TIMEOUT_MS);
    pending.set(id, {
      accept: () => {
        accept();
        if (file && file.kind !== "other") void download(file.msg).then((b64) => toApp({ t: "file", id, b64 }));
      },
      done: (t) => {
        clearTimeout(timer);
        resolve(t);
      },
    });
    toApp({ t: "msg", id, jid, alt, group, text, file: file && { name: file.name, kind: file.kind } });
  });
}

async function handle(m: WAMessage) {
  const jid = m.key.remoteJid;
  if (!jid || m.key.fromMe) return;
  const group = isJidGroup(jid) ? jid : null;
  // Pengirim: lawan bicara di chat pribadi, anggota yang menulis di grup.
  const from = group ? m.key.participant : jid;
  if (!from || !(isPnUser(from) || isLidUser(from))) return;
  if (!m.message || m.message.protocolMessage || m.message.reactionMessage) return;
  const ts = Number(m.messageTimestamp ?? 0);
  if (ts && Date.now() / 1000 - ts > STALE_SEC) return;
  const text = group ? taggedText([sock.user?.id, sock.user?.lid], contextOf(m)?.mentionedJid, textOf(m)) : textOf(m);
  if (group && text === null) return;
  // Centang biru dan "mengetik" hanya untuk pesan yang dilayani app; nomor asing tidak melihat apa pun.
  let accepted = false;
  const reply = await ask(from, (group ? m.key.participantAlt : m.key.remoteJidAlt) ?? null, group, text, fileOf(m), () => {
    accepted = true;
    void sock.readMessages([m.key]).catch(() => {});
    void sock.sendPresenceUpdate("composing", jid).catch(() => {});
  });
  if (accepted) await sock.sendPresenceUpdate("paused", jid).catch(() => {});
  if (reply.text) await sock.sendMessage(jid, { text: reply.text }, group ? { quoted: m } : {});
  for (const f of reply.photos) {
    try {
      await sock.sendMessage(jid, { image: Buffer.from(f.b64, "base64"), mimetype: "image/png", caption: f.title });
    } catch (e) {
      console.error("[wa] gagal mengirim gambar:", e instanceof Error ? e.message : e);
      await sock.sendMessage(jid, { text: "Gambar gagal dikirim ke WhatsApp. Minta Sora menggambarnya lagi, atau buka percakapan ini di web." });
    }
  }
  for (const f of reply.files) {
    try {
      await sock.sendMessage(jid, { document: Buffer.from(f.b64, "base64"), mimetype: "application/pdf", fileName: f.name });
    } catch (e) {
      console.error("[wa] gagal mengirim PDF:", e instanceof Error ? e.message : e);
      await sock.sendMessage(jid, { text: "PDF gagal dikirim ke WhatsApp. Silakan unduh melalui tautan web di atas." });
    }
  }
}

// Pesan dari satu orang di satu chat dijawab berurutan; anggota grup lain tidak ikut menunggu.
const queues = new Map<string, Promise<void>>();
sock.ev.on("messages.upsert", ({ messages, type }) => {
  if (type !== "notify") return;
  for (const m of messages) {
    const key = `${m.key.remoteJid ?? ""} ${m.key.participant ?? ""}`;
    const next = (queues.get(key) ?? Promise.resolve()).then(() => handle(m)).catch((e) => console.error("[wa] gagal menjawab:", e instanceof Error ? e.message : e));
    queues.set(key, next);
    void next.finally(() => {
      if (queues.get(key) === next) queues.delete(key);
    });
  }
});

try {
  await sock.connect();
} catch (e) {
  // Sambungan pertama gagal (mis. jaringan). App menyalakan ulang jembatan ini.
  console.error("[wa] gagal tersambung ke WhatsApp:", e instanceof Error ? e.message : e);
  process.exit(1);
}

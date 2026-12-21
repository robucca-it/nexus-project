// Jembatan WhatsApp untuk Sora. Berjalan sebagai layanan systemd `narta-wa` (deploy/setup-whatsapp.sh).
// Tersambung ke nomor khusus Sora sebagai "perangkat tertaut" (WhatsApp Web, lewat Baileys; jalur tidak resmi).
// Tiap pesan teks pribadi diteruskan ke app di 127.0.0.1 (app/api/wa/route.ts); jawabannya dikirim balik.
// Jembatan tidak tahu siapa pengguna dan tidak menyimpan isi pesan; semua aturan akses ada di app.
//
// Variabel lingkungan (dari /etc/narta.env):
//   WA_NUMBER    nomor Sora, mis. 6281234567890 (untuk kode pairing pertama kali)
//   WA_TOKEN     rahasia bersama dengan app
//   WA_AUTH_DIR  folder sesi WhatsApp (bawaan /var/lib/narta-wa)
//   WA_APP_URL   alamat app (bawaan http://127.0.0.1:3000)
import { rm } from "node:fs/promises";
import {
  Browsers,
  DisconnectReason,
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

const NUMBER = (process.env.WA_NUMBER ?? "").replace(/\D/g, "");
const TOKEN = process.env.WA_TOKEN ?? "";
const AUTH_DIR = process.env.WA_AUTH_DIR ?? "/var/lib/narta-wa";
const APP = (process.env.WA_APP_URL ?? "http://127.0.0.1:3000").replace(/\/+$/, "");
const STALE_SEC = 6 * 3600; // pesan lebih tua dari ini (mis. saat server mati lama) tidak dijawab
const MAX_REPLY = 4000;

if (TOKEN.length < 32) {
  console.error("WA_TOKEN belum diisi (minimal 32 karakter). Jalankan deploy/setup-whatsapp.sh.");
  process.exit(1);
}

const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);
// Logger Baileys: hanya peringatan dan galat, tanpa isi pesan.
type Lg = { level: string; child: () => Lg; trace: () => void; debug: () => void; info: () => void; warn: (...a: unknown[]) => void; error: (...a: unknown[]) => void };
const logger: Lg = {
  level: "warn",
  child: () => logger,
  trace: () => {},
  debug: () => {},
  info: () => {},
  warn: (o: unknown, m?: unknown) => console.warn("[baileys]", typeof m === "string" ? m : "", o instanceof Error ? o.message : ""),
  error: (o: unknown, m?: unknown) => console.error("[baileys]", typeof m === "string" ? m : "", o instanceof Error ? o.message : ""),
};

const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
const sock = makeWASocket({
  auth: state,
  logger,
  autoConnect: false, // socket mengurus sambungan ulang sendiri
  browser: Browsers.ubuntu("Sora"),
  markOnlineOnConnect: false, // notifikasi tetap masuk ke HP Sora
  syncFullHistory: false,
  shouldIgnoreJid: (jid) => Boolean(isJidGroup(jid) || isJidBroadcast(jid) || isJidNewsletter(jid)),
});

let pairingAsked = false;
sock.ev.on("creds.update", saveCreds);
sock.ev.on("connection.update", async (u) => {
  if (u.qr && !state.creds.registered && !pairingAsked) {
    if (!/^\d{8,15}$/.test(NUMBER)) {
      console.error("WA_NUMBER belum benar. Isi dengan kode negara, mis. 6281234567890.");
      process.exit(1);
    }
    pairingAsked = true;
    try {
      const code = await sock.requestPairingCode(NUMBER);
      log(`KODE PAIRING: ${code.slice(0, 4)}-${code.slice(4)}`);
      log("Di HP Sora: WhatsApp > Perangkat tertaut > Tautkan perangkat > Tautkan dengan nomor telepon, lalu masukkan kode di atas.");
    } catch (e) {
      console.error("Gagal minta kode pairing:", e instanceof Error ? e.message : e);
      process.exit(1);
    }
  }
  if (u.connection === "open") log(`Tersambung sebagai ${sock.user?.id ?? "?"}`);
  if (u.connection === "close") {
    const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
    if (code === DisconnectReason.loggedOut) {
      // Perangkat dilepas dari HP Sora. Sesi lama dihapus; layanan berhenti sampai di-pair ulang
      // (systemctl restart narta-wa akan mencetak kode baru).
      log("Logout dari HP Sora. Sesi dihapus. Pair ulang dengan: systemctl restart narta-wa");
      await rm(AUTH_DIR + "/", { recursive: true, force: true }).catch(() => {});
      process.exit(0);
    }
    if (code === DisconnectReason.connectionReplaced) {
      log("Sesi dipakai di tempat lain. Berhenti.");
      process.exit(0);
    }
    log(`Sambungan terputus (${code ?? "?"}), menyambung ulang…`);
  }
});

function textOf(m: WAMessage): string | null {
  const c = normalizeMessageContent(m.message);
  return c?.conversation ?? c?.extendedTextMessage?.text ?? c?.imageMessage?.caption ?? c?.videoMessage?.caption ?? c?.documentMessage?.caption ?? null;
}

async function ask(jid: string, alt: string | null, text: string | null): Promise<string | null> {
  const res = await fetch(`${APP}/api/wa`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ jid, alt, text }),
    signal: AbortSignal.timeout(300_000),
  });
  if (!res.ok) throw new Error(`app menjawab HTTP ${res.status}`);
  const body = (await res.json()) as { reply?: string | null };
  return body.reply ?? null;
}

// Pesan dari satu nomor dijawab berurutan.
const queues = new Map<string, Promise<void>>();

async function handle(m: WAMessage) {
  const jid = m.key.remoteJid;
  if (!jid || m.key.fromMe || !(isPnUser(jid) || isLidUser(jid))) return;
  if (!m.message || m.message.protocolMessage || m.message.reactionMessage) return;
  const ts = Number(m.messageTimestamp ?? 0);
  if (ts && Date.now() / 1000 - ts > STALE_SEC) return;
  const alt = m.key.remoteJidAlt ?? null;
  const text = textOf(m);
  await sock.readMessages([m.key]).catch(() => {});
  await sock.sendPresenceUpdate("composing", jid).catch(() => {});
  let reply: string | null;
  try {
    reply = await ask(jid, alt, text);
  } catch (e) {
    console.error("Gagal meneruskan ke app:", e instanceof Error ? e.message : e);
    reply = "Sora lagi nggak bisa dihubungi. Coba lagi sebentar lagi.";
  }
  await sock.sendPresenceUpdate("paused", jid).catch(() => {});
  if (reply) await sock.sendMessage(jid, { text: reply.slice(0, MAX_REPLY * 4) });
}

sock.ev.on("messages.upsert", ({ messages, type }) => {
  if (type !== "notify") return;
  for (const m of messages) {
    const key = m.key.remoteJid ?? "";
    const next = (queues.get(key) ?? Promise.resolve()).then(() => handle(m)).catch((e) => console.error("Gagal menjawab:", e instanceof Error ? e.message : e));
    queues.set(key, next);
    void next.finally(() => {
      if (queues.get(key) === next) queues.delete(key);
    });
  }
});

for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => process.exit(0));

process.on("unhandledRejection", (e) => console.error("Galat:", e instanceof Error ? e.message : e));
try {
  await sock.connect();
} catch (e) {
  // Sambungan pertama gagal (mis. jaringan). systemd menyalakan ulang layanan ini.
  console.error("Gagal tersambung ke WhatsApp:", e instanceof Error ? e.message : e);
  process.exit(1);
}
log("Jembatan WhatsApp Sora jalan.");

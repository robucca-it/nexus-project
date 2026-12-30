// Jawab satu pesan WhatsApp yang masuk ke nomor Sora (dipanggil oleh lib/waProcess.ts).
// Pesan dari nomor yang belum terhubung DIDIAMKAN (tidak dibalas, tidak ditandai dibaca): kalau QR keliru
// di-scan dengan nomor pribadi, orang lain tidak menerima balasan otomatis apa pun.
// Di grup (msg.group terisi) jembatan hanya meneruskan pesan yang men-tag Sora. Hak aksesnya tetap milik penanya, tetapi
// jawabannya terbaca seluruh grup: percakapannya terpisah dari chat pribadi dan to-do pribadi tidak dibaca.
// PDF dan gambar yang dikirim (atau dibalas) dibaca Sora (lib/chatFiles.ts), mis. untuk diperiksa.
// Gambar dan video yang diminta langsung dibuat (lib/waMedia.ts); hasilnya menyusul di chat yang sama.
// Kembalian: teks balasan beserta PDF dan gambar 2D yang dibuat Sora, atau null = jangan balas apa pun. onAccept dipanggil bila pesan akan dilayani.
import { MAX_TOOL_ROUNDS, TOOLS, runTool, type ToolChat } from "./assistantTools.ts";
import { busyChats, chatContext, saveReply, startTurn, undoTurn } from "./assistant.ts";
import { findLinkCode, groupChat, linkByCode, setGroupChat, setWaChat, toWhatsApp, userForJid, waBaseUrl } from "./whatsapp.ts";
import type { DB } from "./db.ts";
import { pick } from "./i18n.ts";
import { hideCodes } from "./projectNames.ts";
import { REPORT_TOOL, sendReport } from "./clientReport.ts";
import { chatPdfs } from "./pdfDocs.ts";
import { pdfFile, type PdfFile } from "./pdfFile.ts";
import { chatSketches } from "./sketch.ts";
import { todayWIB } from "./util.ts";
import { mediaProvider } from "./mediaProvider.ts";
import { objectStore } from "./storage.ts";
import { checkBriefFiles, type BriefFile } from "./briefFiles.ts";
import { READ_FILE_TOOL, dropFiles, filesNote, holdFiles, readStoredFile, waFiles, withFiles } from "./chatFiles.ts";
import { forgetPhoto, madeReply, makeMedia, mediaContext, MEDIA_TOOL, recentPhoto, rememberPhoto, type MediaTurn } from "./waMedia.ts";

export type WaPhoto = { title: string; body: Buffer };
export type WaReply = { text: string; files: PdfFile[]; photos: WaPhoto[] };
const say = (text: string): WaReply => ({ text, files: [], photos: [] });

/** File di pesan yang masuk (atau yang dibalasnya). fetch dipanggil hanya bila pengirimnya dilayani; null = gagal diunduh. */
export type WaFile = { name: string | null; kind: "image" | "pdf" | "other"; fetch: () => Promise<Uint8Array | null> };
const EXPORT_HINT = "Sora dapat membaca PDF, JPG, PNG, dan WebP. Simpan file ini sebagai PDF, lalu kirim ulang.";

/** Unduh dan pegang file untuk percakapan ini. note = catatan di pesan pengguna; problem = alasan file tidak bisa dibaca. */
async function takeFile(f: WaFile, userId: number, group: string | null): Promise<{ note: string; problem: string | null; photo: boolean }> {
  const what = f.kind === "image" ? "Foto" : "File";
  const title = f.name ? `${what} "${f.name.replace(/\s+/g, " ").slice(0, 120)}"` : what;
  const bad = (problem: string, photo = false) => ({ note: `[${title} terlampir, tetapi tidak dapat dibaca Sora. ${problem}]`, problem, photo });
  if (f.kind === "other") return bad(EXPORT_HINT);
  const data = await f.fetch();
  const photo = data !== null && f.kind === "image" && rememberPhoto(userId, group, data) !== null;
  if (!data) return bad(`${what} tidak dapat dibaca. Kirim ulang sebagai ${f.kind === "image" ? "JPG, PNG, atau WebP" : "PDF"} (maksimal 7 MB).`);
  const checked = checkBriefFiles([{ name: f.name ?? (f.kind === "image" ? "Foto WhatsApp" : "Dokumen WhatsApp"), data: Buffer.from(data) }]);
  if (!checked.ok) return bad(pick(checked.error, "id"), photo);
  holdFiles(waFiles(userId, group), checked.files);
  return { note: `[${title} terlampir]`, problem: null, photo };
}

/** PDF yang dibuat di giliran ini. Yang gagal digambar dilewati: tautan web di balasan tetap ada. */
export async function turnPdfs(conn: DB, user: Parameters<typeof pdfFile>[1], turn: { chatId: number; messageId: number }): Promise<PdfFile[]> {
  const out: PdfFile[] = [];
  for (const r of chatPdfs(conn, turn.chatId).filter((x) => x.message_id === turn.messageId)) {
    try {
      const f = await pdfFile(conn, user, r);
      if (f) out.push(f);
    } catch (e) {
      console.error("[wa pdf]", r.id, e);
    }
  }
  return out;
}

/** Gambar 2D yang dibuat di giliran ini, sebagai foto. failed = ada yang gagal digambar (tetap terbuka di web). */
export async function turnPhotos(conn: DB, turn: { chatId: number; messageId: number }): Promise<{ photos: WaPhoto[]; failed: boolean }> {
  const photos: WaPhoto[] = [];
  let failed = false;
  for (const r of chatSketches(conn, turn.chatId).filter((x) => x.message_id === turn.messageId)) {
    try {
      const { sketchPng } = await import("./sketchPng.ts");
      photos.push({ title: r.spec.judul, body: await sketchPng(r.spec) });
    } catch (e) {
      failed = true;
      console.error("[wa gambar]", r.id, e);
    }
  }
  return { photos, failed };
}

const GROUP_NOTE =
  "Pertanyaan ini datang dari GRUP WhatsApp dan jawabanmu terbaca semua anggotanya, mungkin termasuk klien. Jawab hanya yang ditanyakan, singkat, tanpa menambahkan data internal lain (harga, tagihan, kas, prospek, atau klien lain). Kamu hanya melihat pesan yang men-tag kamu, bukan obrolan grup lainnya.";

const codeTries: Map<string, number[]> = ((globalThis as { __soraWaTries?: Map<string, number[]> }).__soraWaTries ??= new Map());
const HOUR = 3_600_000;
const MAX_CODE_TRIES = 5;

export async function answerWhatsApp(conn: DB, msg: { jid: string; alt: string | null; group?: string | null; text: string | null; file?: WaFile }, onAccept: () => void = () => {}): Promise<WaReply | null> {
  const { jid, alt, text } = msg;
  const group = msg.group ?? null;
  const now = Date.now();

  // Kode tautan hanya lewat chat pribadi: di grup kodenya terbaca orang lain.
  const code = text && !group ? findLinkCode(text) : null;
  if (code) {
    onAccept();
    // Batasi tebakan kode per nomor.
    const tries = (codeTries.get(jid) ?? []).filter((t) => now - t < HOUR);
    if (tries.length >= MAX_CODE_TRIES) return say("Terlalu banyak percobaan dengan kode yang salah. Silakan coba lagi dalam satu jam.");
    const name = linkByCode(conn, code, jid, alt);
    if (!name) {
      codeTries.set(jid, [...tries, now]);
      return say("Kode salah atau sudah kedaluwarsa. Buat kode baru di halaman Akun.");
    }
    codeTries.delete(jid);
    return say(`Nomor ini telah terhubung ke akun ${name}. Anda dapat bertanya kepada Sora di sini. Ketik *baru* untuk memulai percakapan baru.`);
  }

  const user = userForJid(conn, jid, alt);
  if (!user) return null;
  onAccept();
  const saved = group ? groupChat(conn, user.id, group) : user.chat_id;
  const setChat = (id: number | null) => (group ? setGroupChat(conn, user.id, group, id) : setWaChat(conn, user.id, id));
  const fileKey = waFiles(user.id, group);
  const got = msg.file ? await takeFile(msg.file, user.id, group) : null;
  if (msg.file && got && !text?.trim()) {
    if (msg.file.kind === "image") return say(got.photo || !got.problem ? "Foto diterima. Tulis yang ingin dilakukan, misalnya: periksa apakah sudah benar, jadikan video 5 detik, atau ganti latarnya menjadi pantai." : got.problem);
    return say(got.problem ?? "File diterima. Tulis yang ingin dilakukan, misalnya: periksa apakah sudah benar dan beri saran perbaikan.");
  }
  if (group && text === "") return say("Tulis pertanyaan Anda di pesan yang sama saat men-tag Sora.");
  if (!text?.trim()) return say("Saat ini Sora hanya dapat membaca pesan teks, foto, dan PDF.");
  if (/^\/?(baru|chat baru)$/i.test(text.trim())) {
    setChat(null);
    forgetPhoto(user.id, group);
    dropFiles(fileKey);
    return say("Percakapan baru dimulai.");
  }
  if (saved !== null && busyChats.has(saved)) return say("Sora masih menjawab pesan sebelumnya. Mohon tunggu sebentar.");

  let note = "";
  // Riwayat hanya teks, jadi file yang ikut dikirim dicatat di pesannya.
  const body = got ? `${text}\n\n${got.note}` : text;
  let turn = startTurn(conn, { user, scope: { kind: "umum" }, chatId: saved, text: body });
  if (!turn.ok && saved !== null) {
    // Chat WA penuh atau dihapus dari web: lanjut di chat baru.
    if (turn.code === "full") note = "_Percakapan sebelumnya sudah mencapai batas, jadi percakapan baru dimulai._\n\n";
    turn = startTurn(conn, { user, scope: { kind: "umum" }, chatId: null, text: body });
  }
  if (!turn.ok) return say(pick(turn.error, "id"));
  if (turn.createdChat) {
    setChat(turn.chatId);
    conn.prepare("UPDATE assistant_chats SET title = substr(? || title, 1, 80) WHERE id=?").run(group ? "Grup WhatsApp · " : "WhatsApp · ", turn.chatId);
  }
  const ctx = chatContext(conn, user, turn.scope);
  if (!ctx) {
    undoTurn(conn, turn);
    return say("Sora gagal menjawab. Silakan coba lagi.");
  }

  const photo = msg.file?.kind === "image" && !got?.photo ? null : recentPhoto(user.id, group);
  const turns = withFiles(turn.turns, fileKey, turn.chatId);
  const read: BriefFile[] = [];
  const chat: ToolChat = { kind: ctx.kind, chatId: turn.chatId, messageId: turn.messageId, projectId: null, brandId: null, brandRead: null, whatsapp: true };
  const media: MediaTurn = { chatId: turn.chatId, group, photo, request: text, chat, made: [] };
  const context = `${ctx.context}\n${mediaContext(conn, turn.chatId, photo)}\n${filesNote(turns)}${group ? `\n${GROUP_NOTE}` : ""}`;

  // Dimuat saat dipakai: lib/ai.ts khusus server ("server-only"), sedangkan jalur di atas diuji langsung.
  const { AiError, isUnreadable, streamChat } = await import("./ai.ts");
  busyChats.add(turn.chatId);
  try {
    const today = todayWIB();
    const tools = { defs: [...TOOLS, REPORT_TOOL, READ_FILE_TOOL, MEDIA_TOOL], maxRounds: MAX_TOOL_ROUNDS, onRound: () => { chat.brandFresh = false; }, run: (name: string, args: unknown) => name === MEDIA_TOOL.name ? makeMedia(conn, { store: objectStore(), provider: mediaProvider() }, user, media, args) : name === READ_FILE_TOOL.name ? readStoredFile(conn, objectStore(), user, args, read) : name === REPORT_TOOL.name ? sendReport(conn, user, chat, args) : runTool(conn, user, chat, name, args, today), onTool: () => {} };
    const r = await streamChat("assistant_chat", user.id, context, turns, () => {}, ctx.brand?.text ?? null, ctx.kind, tools);
    saveReply(conn, turn.chatId, r.truncated ? `${r.text}\n\n(Jawaban terpotong karena terlalu panjang. Minta Sora melanjutkan bila perlu.)` : r.text);
    // Kartu draf (Jalankan) dan usulan (Setujui) hanya bisa ditekan di web.
    const cards = conn
      .prepare("SELECT (SELECT COUNT(*) FROM assistant_actions WHERE message_id=?) + (SELECT COUNT(*) FROM assistant_changes WHERE message_id=? AND status='menunggu') AS n")
      .get(turn.messageId, turn.messageId) as { n: number };
    const base = waBaseUrl(conn);
    const files = await turnPdfs(conn, user, turn);
    const { photos, failed } = await turnPhotos(conn, turn);
    const pdfs = chatPdfs(conn, turn.chatId).filter((x) => x.message_id === turn.messageId).length;
    const chatUrl = `${base ?? ""}/asisten?c=${turn.chatId}`;
    const link = `${failed ? `\n\nGambar gagal dibuat sebagai foto. Lihat di web: ${chatUrl}` : ""}${pdfs > 0 ? `\n\nPDF juga tersedia di web: ${chatUrl}` : ""}${cards.n > 0 ? `\n\nKartu persetujuan tersedia di web: ${chatUrl}` : ""}`;
    return { text: toWhatsApp(`${note}${hideCodes(conn, user.agency === "ALL" ? null : user.agency, r.text)}${link}`, base), files, photos };
  } catch (e) {
    if (!(e instanceof AiError)) console.error("[wa]", e);
    // File yang ditolak AI jangan ikut menggagalkan pertanyaan berikutnya.
    if (isUnreadable(e)) dropFiles(fileKey);
    if (media.made.length) {
      // Medianya sudah dikirim ke penyedia dan akan menyusul: jangan bilang gagal, nanti diminta (dan ditagih) lagi.
      saveReply(conn, turn.chatId, madeReply(media));
      return say(madeReply(media));
    }
    undoTurn(conn, turn);
    return say(e instanceof AiError ? pick(e.message, "id") : "Sora gagal menjawab. Silakan coba lagi.");
  } finally {
    busyChats.delete(turn.chatId);
  }
}

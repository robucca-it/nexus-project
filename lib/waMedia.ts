// Gambar dan video lewat Sora di WhatsApp. Berbeda dari web (kartu Jalankan), permintaan di WhatsApp langsung
// dibuat: pesan orangnya sendiri adalah perintahnya. Jalurnya tetap createJob (lib/media.ts), jadi batas
// anggaran, batas permintaan aktif, dan penyimpanan ke Berkas proyek sama dengan halaman Pembuatan media.
//
// Hasil dikirim ke chat tempat ia diminta, termasuk grup (keputusan Hans 2026-12-26), dengan men-tag peminta.
// Kegagalan dan tautan web hanya ke chat pribadinya: itu urusan internal, sedangkan grup bisa berisi klien.
// Akun dan nomor diperiksa lagi saat mengirim: nomor yang sudah diputus atau orang yang sudah pindah divisi
// tidak menerima apa pun, juga di grup.
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import { randomBytes } from "node:crypto";
import type { ToolDef, ToolResult, ToolUser } from "./assistantTools.ts";
import type { Agency } from "./config.ts";
import type { DB } from "./db.ts";
import { pick } from "./i18n.ts";
import { brandGate, mediaBrand, type BrandChat } from "./mediaBrand.ts";
import { createJob, defaultModel, editModelFor, fitRatio, MAX_PROMPT, sniffMedia, syncJob } from "./media.ts";
import type { MediaProvider } from "./mediaProvider.ts";
import { getKurs, rp } from "./money.ts";
import { StoreError, type ObjectStore } from "./storage.ts";
import { ensureGeneralProject } from "./workspace.ts";

/** Durasi video di WhatsApp. Yang lebih panjang (sampai 30 detik, belasan kali lebih mahal) hanya dari web. */
const DURATIONS = [5, 10] as const;
const MAX_PER_TURN = 3;
const HISTORY = 8;
const MAX_SEND_ATTEMPTS = 3;

export const MEDIA_TOOL: ToolDef = {
  name: "buat_media",
  description:
    "Buat gambar atau video SEKARANG, tanpa kartu persetujuan. Biayanya langsung dipotong dari batas anggaran media (gambar ±Rp 1.000, video ±Rp 24.000 per 5 detik), jadi panggil hanya bila pesan terakhir pengguna memang meminta gambar atau video, satu kali per hasil yang diminta (maksimal 3). Bila ada beberapa konsep yang belum dipilih, tanyakan dulu. " +
    "Hasilnya menyusul sebagai file di chat WhatsApp yang sama: jangan bilang sudah jadi. Prompt harus mengikuti brand: bila pengguna menyebut brand, klien, atau proyek, baca_brand dulu dan isi kode_proyek-nya. " +
    "Untuk mengubah atau menggerakkan gambar yang sudah dibuat, isi ubah_nomor; untuk mengolah foto kiriman pengguna, isi pakai_foto.",
  input_schema: {
    type: "object",
    properties: {
      media: { type: "string", enum: ["gambar", "video"] },
      prompt: {
        type: "string",
        description:
          "Bahasa Inggris, maksimal 1500 karakter. Hasil baru: subjek, komposisi, cahaya, material, warna, suasana (video: juga gerak kamera dan subjek). Ubah gambar: sebutkan perubahannya saja, lalu minta hal lain dipertahankan persis. " +
          "Tulisan yang harus muncul disalin persis dalam tanda kutip. Tanpa teks, logo, atau merek kecuali diminta; jangan meniru orang nyata.",
      },
      rasio: { type: "string", enum: ["16:9", "9:16", "1:1", "4:3", "3:4", "4:5"], description: "Kosongkan bila pengguna tidak menyebut format atau orientasi." },
      durasi: { type: "integer", enum: [...DURATIONS], description: "Detik, untuk video. Bawaan 5." },
      suara: { type: "boolean", description: "Video dengan suara, hanya bila diminta." },
      ubah_nomor: { type: "integer", description: "Nomor gambar dari daftar media percakapan ini di <konteks>." },
      pakai_foto: { type: "boolean", description: "true = olah foto yang dikirim pengguna (lihat <konteks>)." },
      kode_proyek: { type: "string", description: "Proyek tempat hasil disimpan, bila pengguna menyebutnya. Kosong = ruang Umum divisi." },
      divisi: { type: "string", enum: ["NRT", "WPB"], description: "Untuk super admin tanpa proyek: NRT kreatif (bawaan), WPB bangunan." },
    },
    required: ["media", "prompt"],
  },
};

// ---- Foto kiriman pengguna

/** Foto terakhir dari satu orang di satu chat, supaya "jadikan video" di pesan berikutnya masih mengenalinya. */
export type Photo = { bytes: Uint8Array; mime: string; ext: string; at: number; /** Berkas yang sudah dibuat dari foto ini, per proyek. */ files: Map<number, number> };
const PHOTO_KEEP_MS = 30 * 60_000;
const photos: Map<string, Photo> = ((globalThis as { __soraWaPhotos?: Map<string, Photo> }).__soraWaPhotos ??= new Map());
const photoKey = (userId: number, group: string | null) => `${userId} ${group ?? ""}`;

/** Simpan foto di memori; null bila isinya bukan JPG, PNG, atau WebP. */
export function rememberPhoto(userId: number, group: string | null, bytes: Uint8Array, now = Date.now()): Photo | null {
  const type = sniffMedia(bytes);
  if (!type || !/^image\/(jpeg|png|webp)$/.test(type.mime)) return null;
  for (const [k, v] of photos) if (now - v.at > PHOTO_KEEP_MS) photos.delete(k);
  const photo: Photo = { bytes, ...type, at: now, files: new Map() };
  photos.set(photoKey(userId, group), photo);
  return photo;
}
export function recentPhoto(userId: number, group: string | null, now = Date.now()): Photo | null {
  const p = photos.get(photoKey(userId, group));
  return p && now - p.at <= PHOTO_KEEP_MS ? p : null;
}
export const forgetPhoto = (userId: number, group: string | null): void => void photos.delete(photoKey(userId, group));

async function photoFile(conn: DB, store: ObjectStore, photo: Photo, projectId: number, userId: number): Promise<number> {
  const had = photo.files.get(projectId);
  if (had !== undefined && conn.prepare("SELECT 1 FROM files WHERE id=? AND status='ready'").get(had)) return had;
  const key = `projects/${projectId}/${randomBytes(16).toString("hex")}`;
  const name = `Foto WhatsApp.${photo.ext}`;
  // Baris 'pending' dulu, baru objeknya (aturan lib/files.ts): tidak ada objek tanpa catatan.
  const id = Number(conn.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, uploaded_by) VALUES (?,?,?,?,?,?)").run(projectId, name, key, photo.mime, photo.bytes.byteLength, userId).lastInsertRowid);
  await store.put(key, photo.bytes, { mime: photo.mime, filename: name });
  conn.prepare("UPDATE files SET status='ready' WHERE id=?").run(id);
  photo.files.set(projectId, id);
  return id;
}

// ---- Konteks untuk Sora

type Made = { id: number; kind: "image" | "video"; status: string; text: string; image: number };
const label = (kind: string) => (kind === "video" ? "Video" : "Gambar");

/** Catatan di <konteks>: cara membuat media di WhatsApp, foto yang bisa diolah, dan media yang sudah dibuat di percakapan ini. */
export function mediaContext(conn: DB, chatId: number, photo: Photo | null): string {
  const rows = (
    conn
      .prepare(
        `SELECT j.id, j.kind, j.status, j.prompt AS text, (f.id IS NOT NULL AND j.kind='image') AS image
         FROM wa_media w JOIN media_jobs j ON j.id=w.job_id LEFT JOIN files f ON f.id=j.file_id AND f.status='ready'
         WHERE w.chat_id=? ORDER BY j.id DESC LIMIT ?`,
      )
      .all(chatId, HISTORY) as Made[]
  ).reverse();
  const state = (r: Made) =>
    r.status === "failed" ? "gagal" : r.status === "cancelled" ? "dibatalkan" : r.status !== "done" ? "masih diproses" : r.kind === "video" ? "selesai" : r.image ? "selesai, bisa diubah" : "sudah dihapus";
  const lines = [
    "Percakapan ini lewat WhatsApp. Untuk gambar atau video pakai buat_media, bukan siapkan_draf jenis media.",
    photo
      ? "Foto terakhir dari pengguna bisa diolah menjadi gambar atau video lewat buat_media (pakai_foto), hanya bila ia memintanya."
      : "Tidak ada foto dari pengguna yang bisa diolah. Bila ia ingin mengolah foto, minta ia mengirim atau membalas foto itu.",
  ];
  if (rows.length) lines.push(`Media di percakapan ini, terlama dulu:\n${rows.map((r) => `- nomor ${r.id} (${label(r.kind).toLowerCase()}, ${state(r)}): ${r.text.replace(/\s+/g, " ").slice(0, 300)}`).join("\n")}`);
  return lines.join("\n");
}

// ---- Membuat

export type MediaTurn = { chatId: number; /** Grup tempat diminta; null = chat pribadi. */ group: string | null; photo: Photo | null; /** Pesan asli pengguna, tampil di Pembuatan media. */ request: string; /** Brand yang sudah dibaca Sora di jawaban ini (objek chat yang sama dengan alat lain). */ chat: BrandChat; /** Diisi nomor media yang berhasil dikirim ke penyedia. */ made: { id: number; kind: "image" | "video" }[] };
const no = (text: string): ToolResult => ({ text: pick(text, "id"), error: true });
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

type Proj = { id: number; title: string };
const PROJECT = "SELECT id, title FROM projects WHERE (? IS NULL OR agency=?)";

/** Jalankan alat buat_media. Akses proyek diperiksa dengan akun peminta. */
export async function makeMedia(conn: DB, deps: { store: ObjectStore | null; provider: MediaProvider | null }, u: ToolUser, turn: MediaTurn, raw: unknown): Promise<ToolResult> {
  const { store, provider } = deps;
  const i = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!store || !provider) return no("Pembuatan media belum aktif di aplikasi. Super admin perlu mengaktifkannya.");
  if (turn.made.length >= MAX_PER_TURN) return no(`Maksimal ${MAX_PER_TURN} hasil per pesan.`);
  const kind = i.media === "video" ? "video" : i.media === "gambar" ? "image" : null;
  if (!kind) return no("Isi media: gambar atau video.");
  const ag = u.agency === "ALL" ? null : u.agency;
  const code = text(i.kode_proyek, 40);
  const from = typeof i.ubah_nomor === "number" ? i.ubah_nomor : null;
  const usePhoto = i.pakai_foto === true;
  if (from !== null && usePhoto) return no("Pilih salah satu: ubah_nomor atau pakai_foto.");
  if (usePhoto && !turn.photo) return no("Tidak ada foto dari pengguna. Minta ia mengirim fotonya.");

  let project: Proj | undefined;
  let sourceFileId: number | null = null;
  if (from !== null) {
    // Hanya media dari percakapan ini, dan hasilnya tetap di proyek gambar itu.
    const j = conn
      .prepare(
        `SELECT j.status, j.kind, j.project_id, f.id AS file_id FROM wa_media w JOIN media_jobs j ON j.id=w.job_id
         LEFT JOIN files f ON f.id=j.file_id AND f.status='ready' WHERE w.job_id=? AND w.chat_id=?`,
      )
      .get(from, turn.chatId) as { status: string; kind: string; project_id: number; file_id: number | null } | undefined;
    if (j && ["queued", "running", "saving"].includes(j.status)) return no(`${label(j.kind)} nomor ${from} masih diproses. Minta pengguna mengirim lagi setelah hasilnya masuk.`);
    if (!j || j.kind !== "image" || j.file_id === null) return no(`Nomor ${from} bukan gambar yang bisa diubah di percakapan ini.`);
    project = conn.prepare(`${PROJECT} AND id=?`).get(ag, ag, j.project_id) as Proj | undefined;
    sourceFileId = j.file_id;
  } else if (code) {
    project = conn.prepare(`${PROJECT} AND code=? COLLATE NOCASE`).get(ag, ag, code) as Proj | undefined;
  } else {
    const division: Agency = ag ?? (i.divisi === "WPB" ? "WPB" : "NRT");
    project = conn.prepare(`${PROJECT} AND id=?`).get(ag, ag, ensureGeneralProject(conn, division, u.id)) as Proj | undefined;
  }
  if (!project) return no("Proyek tidak ditemukan atau tidak bisa diakses pengguna ini.");

  const withSource = from !== null || usePhoto;
  const actor = { id: u.id, agency: u.agency, role: u.role ?? ("staff" as const) };
  const wait = brandGate(conn, actor, turn.chat, project.id);
  if (wait) return no(wait);
  // Di ruang tanpa brand (Umum): brand yang sudah dibaca Sora untuk permintaan ini.
  const brandId = mediaBrand(conn, actor, project.id, turn.chat.brandRead ?? null)?.brandId ?? null;
  const model = kind === "image" && sourceFileId !== null ? editModelFor(conn, provider, project.id, sourceFileId) : defaultModel(provider, kind, withSource);
  if (!model) return no(kind === "video" ? "Pembuatan video belum aktif. Tawarkan gambar." : "Pembuatan gambar belum aktif.");
  const ratio = text(i.rasio, 5) || null;
  const duration = kind === "video" ? (i.durasi ?? DURATIONS[0]) : null;
  if (duration !== null && !DURATIONS.some((d) => d === duration)) return no(`Durasi video di WhatsApp ${DURATIONS.join(" atau ")} detik. Untuk durasi lain, arahkan ke halaman Pembuatan media.`);
  try {
    if (usePhoto) sourceFileId = await photoFile(conn, store, turn.photo!, project.id, u.id);
    const r = await createJob(conn, store, provider, {
      projectId: project.id, userId: u.id, model, prompt: text(i.prompt, MAX_PROMPT),
      ratio: withSource ? ratio : fitRatio(model, ratio ?? (kind === "video" ? "9:16" : "1:1")),
      duration: duration as number | null, audio: i.suara === true, sourceFileId, request: turn.request, brandId,
    });
    if (!r.ok) return no(r.error);
    conn.prepare("INSERT INTO wa_media (job_id, user_id, chat_id, group_jid) VALUES (?, ?, ?, ?)").run(r.id, u.id, turn.chatId, turn.group);
    turn.made.push({ id: r.id, kind });
    return {
      text:
        `${label(kind)} nomor ${r.id} sedang dibuat, tersimpan di Pembuatan media "${project.title}". Setelah selesai dikirim otomatis di ${turn.group ? "grup" : "chat"} ini. ` +
        (turn.group ? "Beri tahu dalam satu kalimat, tanpa menyebut biaya." : `Estimasi biaya ${rp(r.estUsd, getKurs(conn))}. Beri tahu dalam satu kalimat.`),
      error: false,
    };
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[wa media]", e);
    return no("Penyimpanan sedang mengalami gangguan. Coba lagi nanti.");
  }
}

/** Balasan pengganti bila Sora gagal menjawab setelah media terlanjur dikirim ke penyedia (dan ditagih). */
export const madeReply = (turn: MediaTurn): string =>
  `${turn.made.map((x) => `${label(x.kind)} nomor ${x.id}`).join(", ")} sedang dibuat. Hasilnya dikirim di sini setelah selesai.`;

// ---- Mengirim hasil

/** Kirim satu pesan ke satu nomor atau grup; false = gagal. Media diambil jembatan langsung dari URL sementara, tidak lewat memori app. */
export type WaSend = (jid: string, msg: { text: string; /** Nomor yang di-tag; teksnya memuat @nomor itu. */ mention: string | null; media: { kind: "image" | "video"; url: string; mime: string } | null }) => Promise<boolean>;

const WAITING = "SELECT job_id FROM wa_media WHERE status='menunggu' ORDER BY job_id LIMIT 8";
export const hasWaMedia = (conn: DB): boolean => conn.prepare(WAITING).get() !== undefined;

/**
 * Majukan media yang diminta lewat WhatsApp dan kirim yang sudah selesai. `send` null = WhatsApp sedang tidak
 * tersambung: statusnya tetap dimajukan, pengirimannya menunggu. Dipanggil berkala oleh lib/waProcess.ts, tidak
 * boleh tumpang tindih. Bila proses mati tepat setelah terkirim, hasil bisa terkirim dua kali; tidak pernah hilang.
 */
export async function deliverWaMedia(conn: DB, store: ObjectStore, provider: MediaProvider, send: WaSend | null, baseUrl: string | null): Promise<void> {
  for (const id of conn.prepare(WAITING).pluck().all() as number[]) {
    await syncJob(conn, store, provider, id);
    if (!send) continue;
    const j = conn
      .prepare(
        `SELECT j.kind, j.status, j.error, j.project_id, j.request, w.attempts, w.group_jid, l.jid, f.object_key, f.mime, (u.agency='ALL' OR u.agency=p.agency) AS allowed
         FROM wa_media w JOIN media_jobs j ON j.id=w.job_id JOIN projects p ON p.id=j.project_id JOIN users u ON u.id=w.user_id
         LEFT JOIN wa_links l ON l.user_id=w.user_id LEFT JOIN files f ON f.id=j.file_id AND f.status='ready' WHERE w.job_id=?`,
      )
      .get(id) as
      | { kind: "image" | "video"; status: string; error: string | null; project_id: number; request: string | null; attempts: number; group_jid: string | null; jid: string | null; object_key: string | null; mime: string | null; allowed: number }
      | undefined;
    if (!j || ["queued", "running", "saving"].includes(j.status)) continue;
    const end = (status: "terkirim" | "gagal" | "batal") => conn.prepare("UPDATE wa_media SET status=? WHERE job_id=?").run(status, id);
    if (!j.jid || !j.allowed || (j.status === "done" && !j.object_key)) {
      end("batal");
      continue;
    }
    const name = `${label(j.kind)} nomor ${id}`;
    const note = (t: string) => ({ to: j.jid!, msg: { text: t, mention: null, media: null } });
    let out: { to: string; msg: Parameters<WaSend>[1] };
    if (j.status === "failed") out = note(`${name} gagal dibuat: ${pick(j.error ?? "", "id") || "penyebab tidak diketahui."}`);
    else if (j.status === "cancelled") out = note(`${name} dibatalkan.`);
    else if (j.attempts >= MAX_SEND_ATTEMPTS) out = note(`${name} selesai, tetapi file-nya gagal dikirim ke WhatsApp. Buka di web: ${baseUrl ?? ""}/projects/${j.project_id}/generate#g${id}`);
    else {
      const asked = (j.request ?? "").replace(/\s+/g, " ").trim();
      const caption = `${name}${asked ? `: ${asked.length > 80 ? `${asked.slice(0, 80)}…` : asked}` : ""}`;
      out = { to: j.group_jid ?? j.jid, msg: { text: j.group_jid ? `@${j.jid.split("@")[0]} ${caption}` : caption, mention: j.group_jid ? j.jid : null, media: { kind: j.kind, url: await store.presignGet(j.object_key!, 900), mime: j.mime! } } };
    }
    if (await send(out.to, out.msg)) end("terkirim");
    // Setelah file gagal beberapa kali, dikirim tautan; tautannya pun gagal = berhenti mencoba.
    else if (j.attempts >= MAX_SEND_ATTEMPTS * 2) end("gagal");
    else conn.prepare("UPDATE wa_media SET attempts=attempts+1 WHERE job_id=?").run(id);
  }
}

// Draf yang bisa dibuat Asisten (pengganti tombol AI di halaman). Alurnya dua langkah:
//   1. AI memanggil alat `siapkan_draf`: server memeriksa akses dan isian, lalu menyimpan KARTU
//      berstatus "menunggu". Belum ada panggilan AI pembuat draf dan belum ada data yang berubah.
//   2. Orang menekan "Jalankan" di kartu: lib/assistantRun.ts memeriksa ulang akses, menjalankan
//      fungsi AI yang sama dengan tombol lama, dan menyimpan hasilnya sebagai draf berlabel AI.
// Jadi AI (atau teks jahat di dalam data) tidak pernah bisa mengubah data tanpa klik manusia.
// Modul ini tanpa AI dan tanpa Next.js supaya bisa diuji langsung.
import type { DB } from "./db.ts";
import { m, plural } from "./i18n.ts";
import { AGENCIES, type Agency } from "./config.ts";
import { hideCodes } from "./projectNames.ts";

export type ActionKind =
  | "tugas" | "laporan" | "strategi_konten" | "rencana_konten" | "paket_konten" | "ringkas_revisi" | "rab" | "pembelian" | "konsep" | "deck" | "media";

type Spec = { label: string; agencies: readonly Agency[]; note: string };

export const ACTIONS: Record<ActionKind, Spec> = {
  tugas: { label: m("Draf tugas dari lingkup pekerjaan", "Draft tasks from the scope of work"), agencies: ["NRT", "WPB"], note: "Memecah scope proyek jadi daftar tugas dengan deadline." },
  laporan: { label: m("Draf laporan bulanan", "Draft monthly report"), agencies: ["NRT", "WPB"], note: "Laporan satu periode (isi `periode`). Proyek Studio Narta: angka media sosial klien terisi otomatis dari insight yang tersimpan. Menimpa draf laporan periode itu." },
  strategi_konten: { label: m("Strategi & pilar konten", "Content strategy & pillars"), agencies: ["NRT"], note: "Dari brief klien (isi `brief`, minimal 30 karakter; kosongkan untuk memakai brief yang tersimpan di halaman konten). Menimpa strategi yang ada." },
  rencana_konten: { label: m("Kalender konten bulanan", "Monthly content calendar"), agencies: ["NRT"], note: "Isi `bulan`, `arah` (arah konten bulan itu), dan `jumlah` (1-31, bawaan 12)." },
  paket_konten: { label: m("Paket konten satu publikasi", "Content package for one post"), agencies: ["NRT"], note: "Caption alternatif, caption khusus platform kedua (Instagram atau TikTok), hashtag, CTA, hook, script, shot list. Isi `konten_id` dari daftar_konten." },
  ringkas_revisi: { label: m("Daftar revisi dari komentar klien", "Revision list from client comments"), agencies: ["NRT"], note: "Untuk konten berstatus revisi di satu `bulan`." },
  rab: { label: m("Struktur RAB", "BOQ structure"), agencies: ["WPB"], note: "Kelompok dan baris pekerjaan tanpa volume dan harga." },
  pembelian: { label: m("Daftar pembelian", "Procurement list"), agencies: ["WPB"], note: "Daftar barang tanpa jumlah dan harga." },
  konsep: { label: m("Arah konsep moodboard", "Moodboard concept directions"), agencies: ["WPB"], note: "Arah konsep sebagai catatan moodboard." },
  deck: { label: m("Draf presentasi", "Draft presentation"), agencies: ["NRT", "WPB"], note: "Slide dari ringkasan proyek." },
  media: {
    label: m("Buat gambar/video", "Generate image/video"),
    agencies: ["NRT", "WPB"],
    note: "Gambar (Nano Banana 3 lewat Google Gemini atau Seedream 5.0 Pro lewat Higgsfield, ±Rp 1.000) atau video 5 detik (Seedance 2.5 lewat Higgsfield, ±Rp 24.000), dipotong batas anggaran media; hasil masuk halaman Pembuatan media proyek. Bila video ditolak karena belum tersedia, tawarkan gambar. " +
      "Isi `media` (gambar atau video), `rasio` (gambar: 16:9, 9:16, 1:1, 4:3, 3:4, 4:5; video: 16:9, 9:16, 1:1, 4:3, 3:4), dan `prompt`: deskripsi visual dalam bahasa Inggris (subjek, komposisi, cahaya, material, warna, suasana), disusun dari konsep yang sudah DIPILIH pengguna di percakapan dan pengetahuan brand bila ada. " +
      "Tanpa teks, logo, atau merek di gambar kecuali diminta; jangan meniru orang nyata. Bila ada beberapa konsep yang belum diputuskan, tanyakan dulu konsep mana yang dipakai.",
  },
};
export const ACTION_KINDS = Object.keys(ACTIONS) as ActionKind[];

/** Paling banyak kartu dari satu pertanyaan. */
export const MAX_ACTIONS_PER_TURN = 3;
/** Kartu yang "jalan" lebih lama dari ini dianggap macet (server berhenti) dan boleh dijalankan lagi. */
export const STALE_MINUTES = 10;

export type ActionInput = { brief?: string; bulan?: string; jumlah?: number; periode?: string; konten_id?: number; arah?: string; media?: "gambar" | "video"; rasio?: string; prompt?: string };

/** Rasio per jenis media (Nano Banana 3 dan Seedance 2.5 di lib/media.ts; Seedream tanpa 4:5 jatuh ke 9:16 di lib/assistantRun.ts). */
export const MEDIA_RATIOS = { gambar: ["16:9", "9:16", "1:1", "4:3", "3:4", "4:5"], video: ["16:9", "9:16", "1:1", "4:3", "3:4"] } as const;
export const MEDIA_PROMPT_MAX = 1500;
export type ActionStatus = "menunggu" | "jalan" | "selesai" | "gagal" | "batal";
export type ActionRow = {
  id: number; chat_id: number; message_id: number; project_id: number; kind: ActionKind; input: ActionInput; summary: string;
  status: ActionStatus; result: string | null; href: string | null; run_by_name: string | null; code: string;
};

type Who = { id: number; agency: Agency | "ALL" };
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Proyek yang boleh disentuh user, atau null (tidak ada dan bukan divisinya tidak dibedakan). */
export function actionProject(conn: DB, u: Who, projectId: number): { id: number; code: string; title: string; agency: Agency; scope: string | null } | null {
  const p = conn.prepare("SELECT id, code, title, agency, scope FROM projects WHERE id=?").get(projectId) as
    { id: number; code: string; title: string; agency: Agency; scope: string | null } | undefined;
  return p && (u.agency === "ALL" || u.agency === p.agency) ? p : null;
}

/**
 * Periksa jenis, proyek, dan isian sebuah draf. Dipakai saat kartu dibuat DAN saat dijalankan
 * (proyek bisa berubah di antaranya). Isian dinormalkan; yang tidak dipakai jenis itu dibuang.
 */
export function checkAction(
  conn: DB, u: Who, kind: unknown, projectId: number, raw: Record<string, unknown>,
): { ok: true; kind: ActionKind; input: ActionInput; summary: string; code: string; title: string } | { ok: false; error: string } {
  if (typeof kind !== "string" || !(kind in ACTIONS)) return { ok: false, error: `Jenis draf tidak dikenal. Pilihan: ${ACTION_KINDS.join(", ")}.` };
  const k = kind as ActionKind;
  const p = actionProject(conn, u, projectId);
  if (!p) return { ok: false, error: m("Proyek tidak ditemukan atau tidak dapat diakses pengguna ini.", "The project was not found or this user cannot access it.") };
  if (!ACTIONS[k].agencies.includes(p.agency)) return { ok: false, error: m(`${ACTIONS[k].label} tidak tersedia untuk proyek divisi ${AGENCIES[p.agency]}.`, `${ACTIONS[k].label} is not available for ${AGENCIES[p.agency]} projects.`) };
  const needScope = k === "tugas" || k === "rab" || k === "pembelian" || k === "konsep" || k === "deck";
  if (needScope && (!p.scope || p.scope.length < 20)) return { ok: false, error: m(`Lingkup pekerjaan proyek ${p.title} belum diisi (minimal 20 karakter). Minta tim melengkapinya di halaman proyek.`, `The scope of work for ${p.title} has not been filled in (at least 20 characters). Ask the team to complete it on the project page.`) };
  const input: ActionInput = {};
  let detail = "";
  switch (k) {
    case "laporan": {
      const v = s(raw.periode, 7);
      if (!MONTH_RE.test(v)) return { ok: false, error: "Isi periode laporan dengan format YYYY-MM." };
      input.periode = v;
      detail = m(` periode ${v}`, ` for ${v}`);
      break;
    }
    case "strategi_konten": {
      // Tanpa brief di isian, pakai brief yang sudah disimpan tim di halaman konten.
      const saved = conn.prepare("SELECT brief FROM content_strategies WHERE project_id=?").pluck().get(p.id) as string | undefined;
      const v = s(raw.brief, 8000) || (saved ?? "").trim().slice(0, 8000);
      if (v.length < 30) return { ok: false, error: "Brief klien minimal 30 karakter. Tanyakan brief-nya ke pengguna dulu." };
      input.brief = v;
      detail = s(raw.brief, 1) ? "" : m(" (brief tersimpan)", " (saved brief)");
      break;
    }
    case "rencana_konten": {
      const bulan = s(raw.bulan, 7);
      const arah = s(raw.arah, 4000) || s(raw.brief, 4000);
      const n = typeof raw.jumlah === "number" && Number.isInteger(raw.jumlah) ? raw.jumlah : 12;
      if (!MONTH_RE.test(bulan)) return { ok: false, error: "Isi bulan dengan format YYYY-MM." };
      if (!arah) return { ok: false, error: "Isi arah konten bulan itu dulu. Tanyakan ke pengguna bila belum jelas." };
      input.bulan = bulan;
      input.arah = arah;
      input.jumlah = Math.min(Math.max(n, 1), 31);
      detail = m(` ${bulan}, ${input.jumlah} konten`, ` ${bulan}, ${input.jumlah} ${plural(input.jumlah, "post")}`);
      break;
    }
    case "paket_konten": {
      const id = typeof raw.konten_id === "number" && Number.isSafeInteger(raw.konten_id) ? raw.konten_id : 0;
      const c = conn.prepare("SELECT idea, publish_date FROM content_items WHERE id=? AND project_id=?").get(id, p.id) as { idea: string; publish_date: string } | undefined;
      if (!c) return { ok: false, error: m("Konten tidak ditemukan di proyek ini. Pakai daftar_konten untuk melihat id-nya.", "The content item was not found in this project.") };
      input.konten_id = id;
      detail = `: ${c.publish_date} "${c.idea.length > 60 ? `${c.idea.slice(0, 60)}…` : c.idea}"`;
      break;
    }
    case "media": {
      const media = raw.media === "video" ? "video" : raw.media === "gambar" ? "gambar" : null;
      if (!media) return { ok: false, error: "Isi media: gambar atau video." };
      const rasio = s(raw.rasio, 5) || (media === "video" ? "9:16" : "1:1");
      if (!(MEDIA_RATIOS[media] as readonly string[]).includes(rasio)) return { ok: false, error: `Rasio ${media} yang tersedia: ${MEDIA_RATIOS[media].join(", ")}.` };
      const prompt = typeof raw.prompt === "string" ? raw.prompt.replace(/\r\n?/g, "\n").trim() : "";
      if (prompt.length < 10) return { ok: false, error: "Tulis prompt deskripsi visualnya dulu (bahasa Inggris)." };
      if (prompt.length > MEDIA_PROMPT_MAX) return { ok: false, error: `Prompt maksimal ${MEDIA_PROMPT_MAX} karakter.` };
      input.media = media;
      input.rasio = rasio;
      input.prompt = prompt;
      detail = media === "video" ? m(`: video 5 detik ${rasio}`, `: 5-second video ${rasio}`) : m(`: gambar ${rasio}`, `: image ${rasio}`);
      break;
    }
    case "ringkas_revisi": {
      const bulan = s(raw.bulan, 7);
      if (!MONTH_RE.test(bulan)) return { ok: false, error: "Isi bulan dengan format YYYY-MM." };
      const n = conn.prepare("SELECT COUNT(*) FROM content_items WHERE project_id=? AND substr(publish_date,1,7)=? AND status='revisi'").pluck().get(p.id, bulan) as number;
      if (!n) return { ok: false, error: m(`Tidak ada konten berstatus revisi di ${bulan}.`, `No content is awaiting revision in ${bulan}.`) };
      input.bulan = bulan;
      detail = m(` ${bulan} (${n} konten)`, ` ${bulan} (${n} ${plural(n, "post")})`);
      break;
    }
  }
  return { ok: true, kind: k, input, summary: `${ACTIONS[k].label}${detail}`, code: p.code, title: p.title };
}

/** Simpan kartu "menunggu". Isian sudah lolos checkAction. */
export function createAction(
  conn: DB, u: Who, o: { chatId: number; messageId: number; projectId: number; kind: unknown; raw: Record<string, unknown> },
): { ok: true; id: number; summary: string; code: string; title: string } | { ok: false; error: string } {
  const n = conn.prepare("SELECT COUNT(*) FROM assistant_actions WHERE message_id=?").pluck().get(o.messageId) as number;
  if (n >= MAX_ACTIONS_PER_TURN) return { ok: false, error: `Maksimal ${MAX_ACTIONS_PER_TURN} kartu draf per pertanyaan.` };
  const c = checkAction(conn, u, o.kind, o.projectId, o.raw);
  if (!c.ok) return c;
  const id = Number(
    conn
      .prepare("INSERT INTO assistant_actions (chat_id, message_id, project_id, kind, input, summary, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(o.chatId, o.messageId, o.projectId, c.kind, JSON.stringify(c.input), `${c.summary} · ${c.title}`, u.id).lastInsertRowid,
  );
  return { ok: true, id, summary: c.summary, code: c.code, title: c.title };
}

type RawRow = Omit<ActionRow, "input"> & { input: string; agency: string };
const parse = (conn: DB, { agency, ...r }: RawRow): ActionRow => {
  let input: ActionInput = {};
  try {
    input = JSON.parse(r.input) as ActionInput;
  } catch {
    // isian rusak: biarkan kosong, checkAction akan menolaknya saat dijalankan
  }
  const clean = (v: string) => hideCodes(conn, agency, v); // kartu lama menyimpan kode proyek
  return { ...r, input, summary: clean(r.summary), result: r.result && clean(r.result) };
};
const SELECT = `SELECT a.id, a.chat_id, a.message_id, a.project_id, a.kind, a.input, a.summary, a.status, a.result, a.href, u.name AS run_by_name, p.code, p.agency
  FROM assistant_actions a JOIN projects p ON p.id=a.project_id LEFT JOIN users u ON u.id=a.run_by`;

/** Kartu satu percakapan (pemanggil sudah memastikan percakapan boleh dilihat). */
export function chatActions(conn: DB, chatId: number): ActionRow[] {
  return (conn.prepare(`${SELECT} WHERE a.chat_id=? ORDER BY a.id`).all(chatId) as RawRow[]).map((r) => parse(conn, r));
}

export function getAction(conn: DB, id: number): ActionRow | null {
  const r = conn.prepare(`${SELECT} WHERE a.id=?`).get(id) as RawRow | undefined;
  return r ? parse(conn, r) : null;
}

/**
 * Ambil hak menjalankan kartu: hanya satu permintaan yang berhasil (klik ganda, dua orang).
 * Kartu yang macet di "jalan" lebih dari STALE_MINUTES boleh diambil lagi.
 */
export function claimAction(conn: DB, id: number, userId: number): boolean {
  return (
    conn
      .prepare(
        `UPDATE assistant_actions SET status='jalan', run_by=?, started_at=datetime('now')
         WHERE id=? AND (status IN ('menunggu','gagal') OR (status='jalan' AND started_at < datetime('now', ?)))`,
      )
      .run(userId, id, `-${STALE_MINUTES} minutes`).changes === 1
  );
}

export function finishAction(conn: DB, id: number, r: { ok: true; message: string; href: string } | { ok: false; error: string }) {
  conn
    .prepare("UPDATE assistant_actions SET status=?, result=?, href=?, done_at=datetime('now') WHERE id=?")
    .run(r.ok ? "selesai" : "gagal", r.ok ? r.message : r.error, r.ok ? r.href : null, id);
}

export function cancelAction(conn: DB, id: number): boolean {
  return conn.prepare("UPDATE assistant_actions SET status='batal', done_at=datetime('now') WHERE id=? AND status IN ('menunggu','gagal')").run(id).changes === 1;
}

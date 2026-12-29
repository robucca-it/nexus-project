import { m } from "./i18n.ts";
// Semua daftar status ada di satu file ini.
// PENTING: dokumen konteks proyek (konvensi status proyek & status pembelian)
// belum diterima. Nilai di bawah adalah placeholder yang wajar dan HARUS
// dicocokkan dengan dokumen konteks sebelum dipakai tim.

export const AGENCIES = {
  NRT: "Studio Narta",
  WPB: "WP Build",
} as const;
export type Agency = keyof typeof AGENCIES;
export const AGENCY_CODES = Object.keys(AGENCIES) as Agency[];

export const PROJECT_KINDS = {
  proyek: m("Proyek (sekali jalan)", "Project (one-off)"),
  retainer: m("Retainer bulanan", "Monthly retainer"),
} as const;
export type ProjectKind = keyof typeof PROJECT_KINDS;

export const PROJECT_STATUSES = {
  draf: m("Draf", "Draft"),
  menunggu_dp: m("Menunggu DP", "Awaiting down payment"),
  berjalan: m("Berjalan", "Active"),
  review_klien: m("Review klien", "Client review"),
  selesai: m("Selesai", "Completed"),
  ditahan: m("Ditahan", "On hold"),
  batal: m("Batal", "Cancelled"),
} as const;
export type ProjectStatus = keyof typeof PROJECT_STATUSES;

export const LEAD_STATUSES = {
  baru: m("Baru", "New"),
  dihubungi: m("Dihubungi", "Contacted"),
  penawaran: m("Penawaran dikirim", "Proposal sent"),
  deal: m("Berhasil", "Won"),
  batal: m("Batal", "Lost"),
} as const;
export type LeadStatus = keyof typeof LEAD_STATUSES;

export const TASK_STATUSES = {
  todo: m("Belum dimulai", "To do"),
  dikerjakan: m("Sedang dikerjakan", "In progress"),
  review: m("Ditinjau", "In review"),
  selesai: m("Selesai", "Completed"),
} as const;
export type TaskStatus = keyof typeof TASK_STATUSES;

export const CONTENT_STATUSES = {
  ide: m("Ide", "Idea"),
  draf: m("Draf", "Draft"),
  review_klien: m("Tinjauan klien", "Client review"),
  revisi: m("Revisi diminta", "Revision requested"),
  disetujui: m("Disetujui", "Approved"),
  terbit: m("Dipublikasikan", "Published"),
} as const;
export type ContentStatus = keyof typeof CONTENT_STATUSES;

export function isKey<T extends Record<string, string>>(obj: T, v: unknown): v is keyof T & string {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(obj, v);
}

// Link pratinjau untuk klien berlaku sekian hari. Belum ada ketentuan dari client;
// nilai ini hanya default yang wajar.
export const REVIEW_LINK_DAYS = 14;

// Platform yang didukung rencana konten AI.
/** Tampilan jadwal konten: papan per hari, kalender bulan, daftar. Pilihan terakhir diingat per perangkat. */
export const BOARD_VIEWS = ["papan", "bulan", "daftar"] as const;
export type BoardView = (typeof BOARD_VIEWS)[number];
export const BOARD_COOKIE = "narta-jadwal";

export const CONTENT_PLATFORMS = ["Instagram Feed", "Instagram Reels", "Instagram Story", "TikTok"] as const;

// Batas ukuran satu berkas proyek. Belum ada ketentuan dari client (ukuran model SketchUp
// dan video belum dijawab); 500 MB cukup untuk gambar, PDF, panorama, dan model 3D umumnya.
// Unggahan satu kali jalan (tidak bisa dilanjutkan bila putus); batas R2 untuk cara ini 5 GiB.
export const MAX_FILE_BYTES = 500 * 1024 * 1024;

// Gambar chat tim sengaja tanpa batas ukuran dari aplikasi (permintaan Hans 2026-12-23). Yang tersisa
// hanya batas R2 untuk satu kali PUT: 5 GiB dikurangi 5 MiB (developers.cloudflare.com/r2/platform/limits).
export const MAX_PUT_BYTES = 5 * 1024 ** 3 - 5 * 1024 ** 2;
export const MAX_IMAGES_PER_MESSAGE = 10;
/** Reaksi yang bisa dipilih di chat tim. */
export const REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;
/** Pesan tersemat per ruang. */
export const MAX_PINS = 3;

// Status pembelian (WP Build). PLACEHOLDER: alur dan status pembelian dari client belum
// diterima. Empat status ini hanya titik awal yang umum dan harus dicocokkan dulu.
export const PURCHASE_STATUSES = {
  rencana: m("Direncanakan", "Planned"),
  dipesan: m("Dipesan", "Ordered"),
  diterima: m("Diterima", "Received"),
  batal: m("Batal", "Cancelled"),
} as const;
export type PurchaseStatus = keyof typeof PURCHASE_STATUSES;

// Status review gambar kerja (WP Build). Alur buatan aplikasi ini, bukan dari dokumen konteks.
export const DRAWING_STATUSES = {
  draf: m("Draf", "Draft"),
  review: m("Menunggu tinjauan", "Awaiting review"),
  revisi: m("Revisi diminta", "Revision requested"),
  disetujui: m("Disetujui", "Approved"),
} as const;
export type DrawingStatus = keyof typeof DRAWING_STATUSES;

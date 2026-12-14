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
  proyek: "Proyek (sekali jalan)",
  retainer: "Retainer bulanan",
} as const;
export type ProjectKind = keyof typeof PROJECT_KINDS;

export const PROJECT_STATUSES = {
  draf: "Draf",
  menunggu_dp: "Menunggu DP",
  berjalan: "Berjalan",
  review_klien: "Review klien",
  selesai: "Selesai",
  ditahan: "Ditahan",
  batal: "Batal",
} as const;
export type ProjectStatus = keyof typeof PROJECT_STATUSES;

export const LEAD_STATUSES = {
  baru: "Baru",
  dihubungi: "Dihubungi",
  penawaran: "Penawaran dikirim",
  deal: "Deal",
  batal: "Batal",
} as const;
export type LeadStatus = keyof typeof LEAD_STATUSES;

export const TASK_STATUSES = {
  todo: "To do",
  dikerjakan: "Dikerjakan",
  review: "Review",
  selesai: "Selesai",
} as const;
export type TaskStatus = keyof typeof TASK_STATUSES;

export const CONTENT_STATUSES = {
  ide: "Ide",
  draf: "Draf",
  review_klien: "Review klien",
  revisi: "Revisi diminta",
  disetujui: "Disetujui",
  terbit: "Terbit",
} as const;
export type ContentStatus = keyof typeof CONTENT_STATUSES;

export function isKey<T extends Record<string, string>>(obj: T, v: unknown): v is keyof T & string {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(obj, v);
}

// Link pratinjau untuk klien berlaku sekian hari. Belum ada ketentuan dari client;
// nilai ini hanya default yang wajar.
export const REVIEW_LINK_DAYS = 14;

// Platform yang didukung rencana konten AI.
export const CONTENT_PLATFORMS = ["Instagram Feed", "Instagram Reels", "Instagram Story", "TikTok"] as const;

// Batas ukuran satu berkas proyek. Belum ada ketentuan dari client (ukuran model SketchUp
// dan video belum dijawab); 500 MB cukup untuk gambar, PDF, panorama, dan model 3D umumnya.
// Unggahan satu kali jalan (tidak bisa dilanjutkan bila putus); batas R2 untuk cara ini 5 GiB.
export const MAX_FILE_BYTES = 500 * 1024 * 1024;

// Status pembelian (WP Build). PLACEHOLDER: alur dan status pembelian dari client belum
// diterima. Empat status ini hanya titik awal yang umum dan harus dicocokkan dulu.
export const PURCHASE_STATUSES = {
  rencana: "Direncanakan",
  dipesan: "Dipesan",
  diterima: "Diterima",
  batal: "Batal",
} as const;
export type PurchaseStatus = keyof typeof PURCHASE_STATUSES;

// Status review gambar kerja (WP Build). Alur buatan aplikasi ini, bukan dari dokumen konteks.
export const DRAWING_STATUSES = {
  draf: "Draf",
  review: "Menunggu review",
  revisi: "Revisi diminta",
  disetujui: "Disetujui",
} as const;
export type DrawingStatus = keyof typeof DRAWING_STATUSES;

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
  disetujui: "Disetujui",
  terbit: "Terbit",
} as const;
export type ContentStatus = keyof typeof CONTENT_STATUSES;

export function isKey<T extends Record<string, string>>(obj: T, v: unknown): v is keyof T & string {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(obj, v);
}

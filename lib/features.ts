// Fitur per proyek dan divisi pemiliknya. Satu sumber untuk panel "Fitur proyek" di halaman
// proyek dan menu per divisi di sidebar. Menambah fitur = menambah baris di sini.
import type { Agency } from "./config";
import type { IconName } from "./ui/Icon";

export type Feature = {
  slug: string;
  label: string;
  note: string;
  agencies: readonly Agency[];
  icon: IconName;
  color: string;
  ai?: boolean;
  /** Tidak dimunculkan di menu divisi di sidebar (sudah punya menu sendiri). */
  noSidebar?: true;
};

const BOTH: readonly Agency[] = ["WPB", "NRT"];

export const FEATURES: readonly Feature[] = [
  { slug: "gambar", label: "Review gambar", note: "Versi gambar kerja, catatan tim, dan persetujuan klien lewat link.", agencies: ["WPB"], icon: "drawing", color: "#0071e3" },
  { slug: "moodboard", label: "Moodboard", note: "Gambar referensi, catatan, tautan, dan arah konsep dari AI.", agencies: ["WPB"], icon: "photo", color: "#ff2d55" },
  { slug: "model", label: "Model 3D", note: "Model GLB yang bisa diputar di browser, dengan ringkasan ukurannya.", agencies: ["WPB"], icon: "cube", color: "#5856d6" },
  { slug: "tur", label: "Tur 360", note: "Panorama per ruang dan satu link tur untuk klien.", agencies: ["WPB"], icon: "pano", color: "#34c759" },
  { slug: "anggaran", label: "Anggaran", note: "RAB dan daftar pembelian; semua angka diisi tim.", agencies: ["WPB"], icon: "receipt", color: "#ff9500" },
  { slug: "konten", label: "Alur konten", note: "Strategi, kalender bulanan, paket konten, dan approval klien.", agencies: ["NRT"], icon: "post", color: "#ff2d55" },
  { slug: "presentasi", label: "Presentasi", note: "Slide untuk klien: tayang dari aplikasi atau simpan sebagai PDF.", agencies: BOTH, icon: "slides", color: "#007aff" },
  { slug: "generate", label: "Generate", note: "Gambar dan video dari deskripsi atau gambar acuan; hasil masuk Berkas.", agencies: BOTH, icon: "sparkle", color: "#af52de", ai: true },
  { slug: "chat", label: "Chat tim", note: "Obrolan tim untuk proyek ini; pesan baru muncul sendiri.", agencies: BOTH, icon: "chats", color: "#34c759", noSidebar: true },
  // Menu sidebar-nya "Asisten" (global); dari proyek dibuka dengan konteks proyek itu.
  { slug: "asisten", label: "Asisten AI", note: "Tanya jawab dan brainstorming dengan konteks proyek ini.", agencies: BOTH, icon: "chat", color: "#30b0c7", ai: true, noSidebar: true },
];

export const featuresFor = (agency: Agency): Feature[] => FEATURES.filter((f) => f.agencies.includes(agency));

export const findFeature = (agency: Agency, slug: unknown): Feature | undefined => featuresFor(agency).find((f) => f.slug === slug);

/** Alamat fitur di satu proyek. Alur konten dibuka di bulan berjalan (`month` = "YYYY-MM"). */
export function featureHref(projectId: number, f: Feature, month: string): string {
  if (f.slug === "asisten") return `/asisten?proyek=${projectId}`;
  const base = `/projects/${projectId}/${f.slug}`;
  return f.slug === "konten" ? `${base}?m=${month}` : base;
}

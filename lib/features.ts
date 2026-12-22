// Fitur per proyek dan divisi pemiliknya. Satu sumber untuk panel "Fitur proyek" di halaman
// proyek dan menu per divisi di sidebar. Menambah fitur = menambah baris di sini.
import type { Agency } from "./config";
import type { IconName } from "./ui/Icon";
import { m } from "./i18n.ts";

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
  // Review gambar (/projects/[id]/gambar) disembunyikan dari menu atas permintaan Hans 2026-12-20;
  // halaman, data, dan link review klien (/review/gambar/[token]) tetap ada.
  { slug: "moodboard", label: "Moodboard", note: m("Gambar referensi, catatan, tautan, dan arah konsep dari AI.", "Reference images, notes, links, and AI concept directions."), agencies: ["WPB"], icon: "photo", color: "#ff2d55" },
  { slug: "model", label: m("Model 3D", "3D model"), note: m("Model GLB yang dapat diputar di peramban, dengan ringkasan ukuran.", "GLB models you can rotate in the browser, with a size summary."), agencies: ["WPB"], icon: "cube", color: "#5856d6" },
  { slug: "tur", label: m("Tur virtual 360°", "360° virtual tour"), note: m("Panorama per ruang dan satu tautan tur untuk klien.", "Panoramas by room and a single tour link for the client."), agencies: ["WPB"], icon: "pano", color: "#34c759" },
  { slug: "anggaran", label: m("Anggaran", "Budget"), note: m("RAB dan daftar pembelian; semua angka diisi oleh tim.", "BOQ and procurement list; all figures are entered by the team."), agencies: ["WPB"], icon: "receipt", color: "#ff9500" },
  { slug: "konten", label: m("Perencanaan konten", "Content planning"), note: m("Strategi, kalender bulanan, paket konten, dan persetujuan klien.", "Strategy, monthly calendar, content packages, and client approval."), agencies: ["NRT"], icon: "post", color: "#ff2d55" },
  // Presentasi (/projects/[id]/presentasi) disembunyikan dari menu atas permintaan Hans 2026-12-20;
  // halaman, data, dan draf dari Asisten tetap ada.
  { slug: "generate", label: m("Pembuatan media", "Media generation"), note: m("Gambar dan video dari deskripsi atau gambar acuan; hasil tersimpan di Berkas.", "Images and videos from a description or reference image; results are saved to Files."), agencies: BOTH, icon: "sparkle", color: "#af52de", ai: true },
  { slug: "chat", label: m("Chat tim", "Team chat"), note: m("Percakapan tim untuk proyek ini.", "Team conversation for this project."), agencies: BOTH, icon: "chats", color: "#34c759", noSidebar: true },
  // Menu sidebar-nya "Asisten" (global); dari proyek dibuka dengan konteks proyek itu.
  { slug: "asisten", label: "Sora", note: m("Tanya jawab dan curah gagasan dengan konteks proyek ini.", "Q&A and brainstorming with this project's context."), agencies: BOTH, icon: "chat", color: "#30b0c7", ai: true, noSidebar: true },
];

export const featuresFor = (agency: Agency): Feature[] => FEATURES.filter((f) => f.agencies.includes(agency));

export const findFeature = (agency: Agency, slug: unknown): Feature | undefined => featuresFor(agency).find((f) => f.slug === slug);

/** Alamat fitur di satu proyek. Alur konten dibuka di bulan berjalan (`month` = "YYYY-MM"). */
export function featureHref(projectId: number, f: Feature, month: string): string {
  if (f.slug === "asisten") return `/asisten?proyek=${projectId}`;
  const base = `/projects/${projectId}/${f.slug}`;
  return f.slug === "konten" ? `${base}?m=${month}` : base;
}

/** Satu menu fitur di sidebar untuk semua divisi yang boleh dibuka user (urut seperti FEATURES). */
export type SidebarFeature = { feature: Feature; href: string };
export function sidebarFeatures(allowed: readonly Agency[]): SidebarFeature[] {
  return FEATURES.filter((f) => !f.noSidebar).flatMap((f) => {
    const own = f.agencies.filter((a) => allowed.includes(a));
    if (own.length === 0) return [];
    // Fitur milik satu divisi langsung ke divisinya; fitur bersama (mis. Generate) untuk admin
    // dibuka lewat /fitur/semua/<fitur>, yang memilih divisi terakhir dipakai.
    return [{ feature: f, href: `/fitur/${own.length === 1 ? own[0] : "semua"}/${f.slug}` }];
  });
}

/** Divisi untuk /fitur/semua/<fitur>: divisi terakhir dipakai bila punya fitur itu, kalau tidak yang pertama. */
export function divisionFor(slug: string, allowed: readonly Agency[], last: string | undefined): Agency | undefined {
  const own = allowed.filter((a) => findFeature(a, slug));
  return own.find((a) => a === last) ?? own[0];
}

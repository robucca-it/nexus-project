// Gambar sampul laporan: sudut gedung beton di dalam bingkai lengkung, digambar sendiri sebagai vektor supaya tajam di
// layar maupun PDF. Satu sumber untuk lib/ui/ReportPoster.tsx dan lib/pdfReport.ts.
export const ART = { w: 264, h: 292 };
/** Blok gelap di belakang bingkai, tempat logo divisi. */
export const ART_BLOCK = { x: 112, w: 152 };
export const ART_ARCH = "M0 292V215A113 113 0 0 1 113 102H264V292Z";

/** Bidang ber-gradien garis lurus dari (x1,y1) ke (x2,y2). */
export type ArtShape = { d: string; from: string; to: string; g: [x1: number, y1: number, x2: number, y2: number] };
export const ART_SHAPES: ArtShape[] = [
  { d: "M0 102H264V292H0Z", from: "#3a3b3e", to: "#141416", g: [0, 292, 220, 102] }, // langit
  { d: "M165 122L264 184V292H165Z", from: "#4a4b4d", to: "#17181a", g: [165, 150, 264, 292] }, // sisi teduh
  { d: "M165 122L0 254V292H165Z", from: "#e6e5e1", to: "#a3a29e", g: [165, 130, 20, 292] }, // sisi terang
  { d: "M165 122L0 254V262L165 131Z", from: "#f6f5f2", to: "#c9c8c4", g: [165, 122, 0, 258] }, // bibir atap terang
  { d: "M165 122L264 184V192L165 131Z", from: "#66676a", to: "#2a2b2d", g: [165, 122, 264, 188] }, // bibir atap teduh
  { d: "M121 206L38 262V292H121Z", from: "#0c0c0d", to: "#303134", g: [121, 206, 60, 292] }, // bukaan besar
  { d: "M121 206L110 213.4V292H121Z", from: "#8d8c88", to: "#5d5c59", g: [116, 206, 116, 292] }, // tebal dinding
  { d: "M121 206L38 262L38 268L110 219.5V213.4Z", from: "#c2c1bd", to: "#8a8985", g: [121, 206, 38, 265] }, // plafon bukaan
  { d: "M72 256L64 261.4V292H72Z", from: "#b7b6b2", to: "#77767a", g: [68, 256, 68, 292] }, // kolom dalam
  { d: "M190 186L264 224V292H190Z", from: "#0a0a0b", to: "#1c1d1f", g: [190, 186, 264, 292] }, // bukaan sisi teduh
  { d: "M190 186L197 189.6V292H190Z", from: "#5a5b5e", to: "#2f3032", g: [193, 186, 193, 292] },
];
/** Garis sambungan panel beton: tipis, terang di sisi teduh dan gelap di sisi terang. */
export const ART_JOINTS: { d: string; color: string }[] = [
  { d: "M165 160L0 279M143 140V171M88 184V212M44 219V247", color: "#8f8e8a" },
  { d: "M165 156L264 208M214 153V170M240 169V186", color: "#2b2c2e" },
  { d: "M165 122V292", color: "#f6f5f2" },
];

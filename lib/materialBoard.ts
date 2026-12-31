// Papan material: bentuk tetap semua gambar baru di Moodboard (permintaan Hans 2026-12-31). Yang tampil adalah contoh
// materialnya sendiri, mis. bata roster untuk dinding, bukan gambar ruang yang memakainya. Supaya tidak mengarang:
// - Claude (lib/ai.ts `planMaterials`) memilih material dari data proyek dan menyebut asalnya; usulannya sendiri dibatasi.
// - Bentuk material yang dikenal diambil dari lib/materialCatalog.ts.
// - Material yang terlihat di foto tim digambar dari foto itu, bukan dari teks saja.
// - Tata letaknya ditulis di sini, dan hasilnya diperiksa lagi (`checkSheets`).
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import sharp from "sharp";
import type { BriefFile } from "./briefFiles.ts";
import type { DB } from "./db.ts";
import { m } from "./i18n.ts";
import { queued } from "./markImage.ts";
import { catalogForm } from "./materialCatalog.ts";
import { fitRatio, MAX_PROMPT, mediaModel, type SheetMaterial } from "./media.ts";
import type { ObjectStore } from "./storage.ts";

export type Material = {
  /** Tulisan di gambar. */ label: string;
  /** Nama di katalog; bentuknya diambil dari sana. */ catalog: string | null;
  /** Bahasa Inggris: warna, motif, finishing; ditambah bentuk bila tidak ada di katalog. */ look: string;
  from: SheetMaterial["from"];
  /** Nomor foto acuan yang memperlihatkan material ini, mulai dari 1. */ photo: number | null;
};
export type MaterialPlan = { background: string; materials: Material[] };

export const MAX_MATERIALS = 8;
/** Usulan AI hanya melengkapi papan sampai jumlah ini. */
export const FILL_UP_TO = 5;
export const LABEL_MAX = 24;
export const LOOK_MAX = 130;
/** Foto acuan yang dibaca, termasuk lampiran. */
export const MAX_PHOTOS = 4;

const clean = (s: string, max: number): string => {
  const t = s.replace(/["“”\s]+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).replace(/[\s,;:]+$/, "");
};

/** Material yang dipakai: berlabel, tanpa label ganda, yang bersumber lebih dulu, usulan AI hanya sampai FILL_UP_TO. */
export function usableMaterials(materials: readonly Material[], photos: number): Material[] {
  const seen = new Set<string>();
  const all: Material[] = [];
  for (const x of materials) {
    const label = clean(x.label, LABEL_MAX).toUpperCase();
    const form = catalogForm(x.catalog);
    const extra = clean(x.look, LOOK_MAX);
    const look = form ? (extra ? `${extra}; ${form}` : form) : extra;
    if (!label || !look || seen.has(label)) continue;
    seen.add(label);
    const photo = x.photo !== null && Number.isInteger(x.photo) && x.photo >= 1 && x.photo <= photos ? x.photo : null;
    // "Dari foto" tanpa foto yang ditunjuk tidak bisa dibuktikan, jadi diperlakukan sebagai usulan.
    all.push({ label, catalog: x.catalog, look, photo, from: x.from === "foto" && photo === null ? "usulan" : x.from });
  }
  const sourced = all.filter((x) => x.from !== "usulan").slice(0, MAX_MATERIALS);
  return [...sourced, ...all.filter((x) => x.from === "usulan").slice(0, Math.max(0, FILL_UP_TO - sourced.length))];
}

export type Sheet = { prompt: string; materials: SheetMaterial[]; /** Nomor foto yang dikirim ke model, urut seperti di prompt. */ photos: number[] };

/** Prompt papan material, atau null bila tidak ada material. `photos` = jumlah foto acuan yang dibaca Claude; `attached`: foto pertama dilampirkan pada permintaan ini, jadi selalu ikut dikirim. */
export function buildSheet(plan: MaterialPlan, photos: number, attached = false): Sheet | null {
  const items = usableMaterials(plan.materials, photos);
  if (!items.length) return null;
  const used = [...new Set([...(attached ? [1] : []), ...items.flatMap((x) => x.photo ?? [])])].sort((a, b) => a - b);
  const write = (rows: string[]) => `Interior design material board: a flat, straight-on collage of exactly ${items.length} material ${items.length === 1 ? "sample" : "samples"} on a plain ${clean(plan.background, 60) || "warm off-white"} background.
Each sample is a sharp-edged rectangular swatch filled edge to edge with a photorealistic close-up of the material, front view, even soft light, true-to-scale texture. Swatches differ in size and overlap slightly in one compact centered cluster with a generous empty margin. Knobs, handles and lamps are small cut-out objects lying on the swatches.
Show only the listed materials. No other samples, room, building, furniture, people or hands.${used.length ? "\nAttached pictures are material references only: copy the exact color, pattern and texture of the named material, never the scene or composition." : ""}
Samples, each with its label:
${rows.join("\n")}
Write every label exactly once, spelled exactly as quoted, in small elegant uppercase serif letters, dark brown, in the margin next to its own swatch, with one thin hand-drawn curved arrow from the label to that swatch. No other text, numbers, logo or watermark.`;
  const heads = items.map((x, i) => `${i + 1}. "${x.label}"${x.photo === null ? "" : ` (same material as in picture ${used.indexOf(x.photo) + 1})`}: `);
  // Batas panjang prompt dibagi rata ke uraian material, supaya aturan label di akhir tidak pernah terpotong.
  const room = Math.floor((MAX_PROMPT - write(heads).length) / items.length);
  return { prompt: write(items.map((x, i) => heads[i] + clean(x.look, room))), materials: items.map(({ label, from }) => ({ label, from })), photos: used };
}

/** Rasio papan: pilihan pengguna, atau potret 3:4 (diterima semua model gambar). */
export function boardRatio(key: string | undefined, asked: string | null): string | null {
  const row = mediaModel(key);
  if (row?.ratios) return fitRatio(key, asked ?? "3:4");
  return asked && row?.reframe?.includes(asked) ? asked : "3:4";
}

const MAX_REFERENCE_BYTES = 40 * 1024 * 1024;
const READABLE = "status='ready' AND mime IN ('image/jpeg','image/png','image/webp')";

/** Foto yang diunggah tim ke moodboard ini (bukan gambar AI), terbaru dulu. */
export const teamPhotos = (conn: DB, projectId: number, limit: number): number[] =>
  conn.prepare(`SELECT id FROM files WHERE project_id=? AND board=1 AND ${READABLE} AND size_bytes <= ${MAX_REFERENCE_BYTES}
    AND NOT EXISTS (SELECT 1 FROM media_jobs j WHERE j.file_id=files.id) ORDER BY id DESC LIMIT ?`).pluck().all(projectId, limit) as number[];

/** Gambar yang dikecilkan untuk dibaca Claude dan dikirim sebagai acuan ke model gambar. */
export async function readReference(conn: DB, store: ObjectStore, projectId: number, fileId: number): Promise<{ ok: true; file: BriefFile } | { ok: false; error: string }> {
  const f = conn.prepare(`SELECT name, object_key, size_bytes FROM files WHERE id=? AND project_id=? AND ${READABLE}`).get(fileId, projectId) as { name: string; object_key: string; size_bytes: number } | undefined;
  const error = m("Gambar acuan tidak dapat dibaca. Gunakan JPG, PNG, atau WebP maksimal 40 MB.", "The reference image could not be read. Use a JPG, PNG, or WebP up to 40 MB.");
  if (!f || f.size_bytes > MAX_REFERENCE_BYTES) return { ok: false, error };
  const raw = await store.get(f.object_key);
  if (!raw) return { ok: false, error };
  try {
    const data = await queued(() => sharp(raw, { limitInputPixels: 60_000_000 }).rotate().resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality: 82 }).toBuffer());
    return { ok: true, file: { name: f.name, mime: "image/jpeg", data } };
  } catch (e) {
    console.error("[moodboard acuan]", fileId, e);
    return { ok: false, error };
  }
}

/**
 * Periksa papan yang baru jadi: label salah eja, contoh yang tidak sesuai labelnya, atau material yang hilang. Model
 * gambar bisa salah walau promptnya benar, jadi temuannya ditampilkan di bawah gambar. Tiap papan diperiksa sekali.
 * `check` = lib/ai.ts checkSheet. Kegagalan pemeriksaan tidak mengubah hasilnya.
 */
export async function checkSheets(conn: DB, store: ObjectStore, projectId: number, check: (file: BriefFile, materials: SheetMaterial[]) => Promise<string[]>): Promise<void> {
  const rows = conn
    .prepare(`SELECT id, file_id, params FROM media_jobs WHERE project_id=? AND board=1 AND status='done' AND file_id IS NOT NULL AND json_type(params,'$.materials')='array'
      AND json_type(params,'$.check') IS NULL AND finished_at > datetime('now','-1 hour') ORDER BY id LIMIT 3`)
    .all(projectId) as { id: number; file_id: number; params: string }[];
  for (const r of rows) {
    // Diklaim dulu: halaman yang sama bisa terbuka di beberapa perangkat.
    if (conn.prepare("UPDATE media_jobs SET params=json_set(params,'$.check',json('[]')) WHERE id=? AND json_type(params,'$.check') IS NULL").run(r.id).changes !== 1) continue;
    try {
      const img = await readReference(conn, store, projectId, r.file_id);
      if (!img.ok) continue;
      const issues = (await check(img.file, (JSON.parse(r.params) as { materials: SheetMaterial[] }).materials)).map((s) => s.replace(/\s+/g, " ").trim().slice(0, 160)).filter(Boolean).slice(0, 3);
      if (issues.length) conn.prepare("UPDATE media_jobs SET params=json_set(params,'$.check',json(?)) WHERE id=?").run(JSON.stringify(issues), r.id);
    } catch (e) {
      console.error("[moodboard periksa]", r.id, e);
    }
  }
}

// Papan material: bentuk tetap semua gambar baru di Moodboard (permintaan Hans 2026-12-31). Yang tampil adalah contoh
// materialnya sendiri, mis. bata roster untuk dinding, bukan gambar ruang yang memakainya. Claude (lib/ai.ts
// `planMaterials`) hanya memilih material; tata letaknya ditulis di sini supaya hasilnya selalu sama.
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import sharp from "sharp";
import type { BriefFile } from "./briefFiles.ts";
import type { DB } from "./db.ts";
import { m } from "./i18n.ts";
import { queued } from "./markImage.ts";
import { fitRatio, MAX_PROMPT, mediaModel } from "./media.ts";
import type { ObjectStore } from "./storage.ts";

export type Material = { /** Tulisan di gambar. */ label: string; /** Tampilan materialnya, bahasa Inggris. */ look: string };
export type MaterialPlan = { background: string; materials: Material[] };

export const MAX_MATERIALS = 8;
export const LABEL_MAX = 24;
export const LOOK_MAX = 130;

const clean = (s: string, max: number): string => {
  const t = s.replace(/["“”\s]+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).replace(/[\s,;:]+$/, "");
};

/** Material yang bisa dipakai: berlabel, tanpa label ganda, paling banyak MAX_MATERIALS. */
function usableMaterials(materials: readonly Material[]): Material[] {
  const seen = new Set<string>();
  const out: Material[] = [];
  for (const x of materials) {
    const label = clean(x.label, LABEL_MAX).toUpperCase(), look = clean(x.look, LOOK_MAX);
    if (!label || !look || seen.has(label)) continue;
    seen.add(label);
    out.push({ label, look });
  }
  return out.slice(0, MAX_MATERIALS);
}

/** Prompt untuk model gambar, atau null bila tidak ada material. `reference`: ada gambar acuan yang ikut dikirim. */
export function materialPrompt(plan: MaterialPlan, reference: boolean): string | null {
  const items = usableMaterials(plan.materials);
  if (!items.length) return null;
  const write = (rows: string[]) => `Interior design material board: a flat, straight-on collage of ${items.length} material ${items.length === 1 ? "sample" : "samples"} on a plain ${clean(plan.background, 60) || "warm off-white"} background.
Each sample is a sharp-edged rectangular swatch filled edge to edge with a photorealistic close-up of the material, front view, even soft light, true-to-scale texture. Swatches differ in size and overlap slightly in one compact centered cluster with generous empty margin around it. Hardware and lamps are small cut-out objects lying on top of the swatches.
Show only the materials themselves. No room, building, facade, furniture scene, perspective, people or hands.${reference ? "\nThe attached picture is only a reference: match the color, pattern and texture of the materials seen in it, but do not reproduce its scene or composition." : ""}
Samples, each with its label:
${rows.join("\n")}
Write every label exactly once, spelled exactly as quoted, in small elegant uppercase serif letters, dark brown, in the empty margin next to its own swatch, with one thin hand-drawn curved arrow from the label to that swatch. No other text, numbers, logo or watermark.`;
  // Batas panjang prompt dibagi rata ke uraian material, supaya aturan label di akhir tidak pernah terpotong.
  const heads = items.map((x, i) => `${i + 1}. "${x.label}": `);
  const room = Math.floor((MAX_PROMPT - write(heads).length) / items.length);
  return write(items.map((x, i) => heads[i] + clean(x.look, Math.min(LOOK_MAX, room))));
}

/** Rasio papan: pilihan pengguna, atau potret 3:4 (diterima semua model gambar). */
export function boardRatio(key: string | undefined, asked: string | null): string | null {
  const row = mediaModel(key);
  if (row?.ratios) return fitRatio(key, asked ?? "3:4");
  return asked && row?.reframe?.includes(asked) ? asked : "3:4";
}

const MAX_REFERENCE_BYTES = 40 * 1024 * 1024;

/** Gambar acuan yang dikecilkan untuk dibaca Claude, supaya material yang ditulisnya memang ada di gambar itu. */
export async function readReference(conn: DB, store: ObjectStore, projectId: number, fileId: number): Promise<{ ok: true; file: BriefFile } | { ok: false; error: string }> {
  const f = conn.prepare("SELECT object_key, size_bytes FROM files WHERE id=? AND project_id=? AND status='ready' AND mime IN ('image/jpeg','image/png','image/webp')").get(fileId, projectId) as { object_key: string; size_bytes: number } | undefined;
  const error = m("Gambar acuan tidak dapat dibaca. Gunakan JPG, PNG, atau WebP maksimal 40 MB.", "The reference image could not be read. Use a JPG, PNG, or WebP up to 40 MB.");
  if (!f || f.size_bytes > MAX_REFERENCE_BYTES) return { ok: false, error };
  const raw = await store.get(f.object_key);
  if (!raw) return { ok: false, error };
  try {
    const data = await queued(() => sharp(raw, { limitInputPixels: 60_000_000 }).rotate().resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality: 82 }).toBuffer());
    return { ok: true, file: { name: "gambar acuan.jpg", mime: "image/jpeg", data } };
  } catch (e) {
    console.error("[moodboard acuan]", fileId, e);
    return { ok: false, error };
  }
}

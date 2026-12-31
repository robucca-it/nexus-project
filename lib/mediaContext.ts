// Ingatan ruang Pembuatan media dan Moodboard: permintaan lanjutan ("tulisannya lebih kecil") diterapkan ke gambar
// yang sudah ada di ruang itu. Model gambar hanya menerima satu prompt, jadi Claude (lib/ai.ts
// `readMediaContext`) membaca riwayat dan memutuskan: ubah gambar yang mana, atau buat baru. Modul ini
// menyiapkan riwayatnya dan memeriksa keputusan itu. Tidak bergantung pada Next.js supaya bisa diuji langsung.
import type { MediaContextPlan } from "./ai.ts";
import type { DB } from "./db.ts";
import { m } from "./i18n.ts";
import { MAX_PROMPT, mediaModel, sourcePair, type MediaKind, type MediaModel } from "./media.ts";

/** Permintaan terakhir yang ikut dibaca; cukup untuk lanjutan, dan konteksnya tetap pendek. */
export const HISTORY_LIMIT = 8;
const HISTORY_TEXT = 600;

export type HistoryEntry = {
  id: number; kind: MediaKind; text: string; status: string; ratio: string | null; mine: boolean; at: string;
  /** Gambar hasil yang bisa diolah lagi; null bila belum ada, sudah dihapus, atau bukan gambar. */
  fileId: number | null;
  /** Permintaan yang gambarnya diolah oleh permintaan ini. */
  fromId: number | null;
  /** Hanya area yang ditandai pengguna di gambar itu yang diubah. */
  marked: boolean;
  /** Papan material Moodboard; gambar moodboard lama bukan. */
  sheet: boolean;
  /** Label di papan material baru; null untuk hasil ubahan. */
  labels: string | null;
};

/** Permintaan gambar dan video terakhir di ruang satu proyek, terlama dulu. `board`: hanya yang tampil di Moodboard. */
export function mediaHistory(conn: DB, projectId: number, userId: number, { board = false, limit = HISTORY_LIMIT }: { board?: boolean; limit?: number } = {}): HistoryEntry[] {
  const rows = conn
    .prepare(
      `SELECT j.id, j.kind, COALESCE(j.request, j.prompt) AS text, j.status, json_extract(j.params, '$.ratio') AS ratio, j.user_id IS ? AS mine, j.mark IS NOT NULL AS marked, json_extract(j.params, '$.sheet') IS NOT NULL AS sheet,
              (SELECT group_concat(json_extract(x.value, '$.label'), ', ') FROM json_each(j.params, '$.materials') x) AS labels,
              strftime('%Y-%m-%d %H:%M', j.created_at, '+7 hours') AS at, f.id AS fileId,
              (SELECT MAX(s.id) FROM media_jobs s WHERE s.file_id=j.source_file_id AND s.project_id=j.project_id) AS fromId
       FROM media_jobs j LEFT JOIN files f ON f.id=j.file_id AND f.status='ready' AND f.mime IN ('image/jpeg','image/png','image/webp')
       WHERE j.project_id=? AND j.kind IN ('image','video') AND (? = 0 OR j.board=1) ORDER BY j.id DESC LIMIT ?`,
    )
    .all(userId, projectId, board ? 1 : 0, limit) as (Omit<HistoryEntry, "mine" | "marked" | "sheet"> & { mine: number; marked: number; sheet: number })[];
  return rows.reverse().map((r) => ({ ...r, mine: r.mine === 1, marked: r.marked === 1, sheet: r.sheet === 1 }));
}

const running = (h: HistoryEntry): boolean => h.status === "queued" || h.status === "running" || h.status === "saving";

function stateOf(h: HistoryEntry): string {
  if (running(h)) return "masih diproses";
  if (h.status === "failed") return "gagal";
  if (h.status === "cancelled") return "dibatalkan";
  if (h.kind === "video") return "video selesai";
  return h.fileId === null ? "gambar terhapus" : "gambar siap";
}

/** Riwayat untuk prompt: satu permintaan per baris, tanpa nama orang. */
export function historyText(history: readonly HistoryEntry[]): string {
  return history
    .map((h) => {
      const text = h.text.replace(/\s+/g, " ").trim();
      const info = [h.at, h.kind === "video" ? "video" : "gambar", h.ratio, h.fromId === null ? null : `mengolah gambar nomor ${h.fromId}`, h.labels ? `berlabel ${h.labels}` : null, h.marked ? "hanya bagian yang ditandai pengguna" : null, h.mine ? "pengirim yang sama" : "anggota tim lain", stateOf(h)].filter(Boolean).join(", ");
      return `Nomor ${h.id} (${info}): ${text.length > HISTORY_TEXT ? `${text.slice(0, HISTORY_TEXT)}…` : text}`;
    })
    .join("\n");
}

/** Permintaan ini perlu dibaca bersama riwayat: jenis teks (tanpa gambar acuan pilihan pengguna) yang punya pasangan pengolah gambar. */
export const needsContext = (row: MediaModel | undefined, history: readonly HistoryEntry[]): row is MediaModel => row !== undefined && sourcePair(row) !== null && history.length > 0;

export type Resolved = { ok: true; model: string; prompt: string; ratio: string | null; sourceFileId: number | null; /** Teks asli pengguna bila promptnya disusun AI. */ request: string | null } | { ok: false; error: string };

/** Rasio untuk hasil baru saat pengguna membiarkan "Otomatis". */
export const autoRatio = (row: MediaModel | undefined, ratio: string | null): string | null => ratio ?? row?.ratios?.[0] ?? null;

/**
 * Terapkan keputusan AI pada permintaan. `ratio` = pilihan pengguna (null = Otomatis) dan selalu menang
 * atas usulan AI. Keputusan yang tidak bisa dijalankan ditolak, bukan diam-diam menjadi gambar baru yang ditagih.
 */
export function applyContext(history: readonly HistoryEntry[], row: MediaModel, plan: MediaContextPlan, p: { text: string; ratio: string | null }): Resolved {
  const prompt = plan.prompt?.trim().slice(0, MAX_PROMPT) || null;
  if (plan.action === "baru") {
    const want = p.ratio ?? (plan.ratio && row.ratios?.includes(plan.ratio) ? plan.ratio : null);
    return { ok: true, model: row.key, prompt: prompt ?? p.text, ratio: autoRatio(row, want), sourceFileId: null, request: prompt ? p.text : null };
  }
  const target = history.find((h) => h.id === plan.target);
  if (target && running(target) && target.kind === "image") return { ok: false, error: m("Gambar yang ingin diubah masih diproses. Kirim lagi setelah selesai.", "The image you want to change is still being generated. Send again once it is finished.") };
  const key = sourcePair(row);
  if (!target || target.fileId === null || !key) return { ok: false, error: m("Gambar yang ingin diubah tidak ditemukan. Unggah gambarnya atau tulis deskripsi lengkap.", "The image you want to change was not found. Upload it or write a full description.") };
  const ratio = p.ratio ?? plan.ratio;
  return {
    ok: true, model: key, prompt: prompt ?? p.text,
    ratio: ratio && mediaModel(key)?.reframe?.includes(ratio) ? ratio : null,
    sourceFileId: target.fileId, request: prompt ? p.text : null,
  };
}

// Visual AI per butir konten (Alur konten Studio Narta): bahan prompt, daftar hasil, dan pelampiran.
// Hasil generate TIDAK otomatis menjadi lampiran konten, karena lampiran bisa terbuka lewat link
// pratinjau klien (lib/files.ts reviewFile). Tim memilih hasil yang dipakai dengan "Lampirin".
// Tidak bergantung pada Next.js.
import type { DB } from "./db.ts";
import { parsePillars } from "./content.ts";
import { m } from "./i18n.ts";

const clip = (s: string | null | undefined, max: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Rasio bawaan per platform: Reels/Story/TikTok vertikal penuh, Feed 4:5. */
export function defaultRatio(platform: string): string {
  if (/reels|story|tiktok/i.test(platform)) return "9:16";
  if (/feed/i.test(platform)) return "4:5";
  return "1:1";
}

type Item = { id: number; platform: string; pillar: string | null; idea: string; caption: string | null; hook: string | null; script: string | null; shot_list: string | null; publish_date: string };

/** Butir konten milik proyek ini, atau undefined. */
export function contentItem(conn: DB, projectId: number, contentId: number): Item | undefined {
  return conn
    .prepare("SELECT id, platform, pillar, idea, caption, hook, script, shot_list, publish_date FROM content_items WHERE id=? AND project_id=?")
    .get(contentId, projectId) as Item | undefined;
}

/**
 * Bahan prompt visual satu posting: konteks strategi (audiens, tone, tujuan pilar) dan isi posting
 * (ide, caption, hook, script, shot list). Brief mentah klien tidak ikut: panjang dan bisa berisi data rahasia.
 */
export function contentBrief(conn: DB, projectId: number, it: Item): string {
  const p = conn.prepare("SELECT p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?").get(projectId) as { title: string; client: string };
  const st = conn.prepare("SELECT audience, tone, pillars FROM content_strategies WHERE project_id=?").get(projectId) as { audience: string | null; tone: string | null; pillars: string } | undefined;
  const pillar = it.pillar ? parsePillars(st?.pillars).find((x) => x.name === it.pillar) : undefined;
  const lines = [`Konten media sosial untuk klien ${p.client} (proyek ${p.title}).`, `Platform: ${it.platform}`];
  if (st?.audience) lines.push(`Audiens: ${clip(st.audience, 600)}`);
  if (st?.tone) lines.push(`Tone: ${clip(st.tone, 400)}`);
  if (it.pillar) lines.push(`Pilar: ${it.pillar}${pillar?.goal ? ` (${clip(pillar.goal, 200)})` : ""}`);
  lines.push(`Ide: ${clip(it.idea, 600)}`);
  if (it.caption) lines.push(`Caption: ${clip(it.caption, 1200)}`);
  if (it.hook) lines.push(`Hook: ${clip(it.hook, 300)}`);
  if (it.script) lines.push(`Script: ${clip(it.script, 1500)}`);
  if (it.shot_list) lines.push(`Shot list: ${clip(it.shot_list, 800)}`);
  return lines.join("\n");
}

export type ContentJob = { id: number; content_id: number; kind: "image" | "video"; status: string; error: string | null; file_id: number | null; file_mime: string | null; attached: number };

/**
 * Permintaan visual AI per butir konten. Yang gagal hanya tampil sehari; yang selesai tampil selama
 * berkasnya masih ada (hasil yang berkasnya dihapus tidak berguna lagi di sini).
 */
export function contentJobs(conn: DB, projectId: number, contentIds: number[]): Map<number, ContentJob[]> {
  const out = new Map<number, ContentJob[]>();
  if (contentIds.length === 0) return out;
  const rows = conn
    .prepare(
      `SELECT j.id, j.content_id, j.kind, j.status, j.error, f.id AS file_id, f.mime AS file_mime, (f.content_id IS NOT NULL) AS attached
       FROM media_jobs j LEFT JOIN files f ON f.id=j.file_id AND f.status='ready'
       WHERE j.project_id=? AND j.content_id IN (SELECT value FROM json_each(?))
         AND (j.status IN ('queued','running','saving') OR (j.status='failed' AND j.created_at > datetime('now','-1 day')) OR (j.status='done' AND f.id IS NOT NULL))
       ORDER BY j.id DESC LIMIT 200`,
    )
    .all(projectId, JSON.stringify(contentIds)) as ContentJob[];
  for (const r of rows) out.set(r.content_id, [...(out.get(r.content_id) ?? []), r]);
  return out;
}

/**
 * Lampirkan hasil AI ke butir kontennya. Hanya berkas hasil job untuk konten itu sendiri (bukan berkas
 * proyek sembarang), dan hanya sekali.
 */
export function attachResult(conn: DB, projectId: number, jobId: number): { ok: true; contentId: number } | { ok: false; error: string } {
  const j = conn
    .prepare("SELECT j.content_id, f.id AS file_id, f.content_id AS attached FROM media_jobs j JOIN files f ON f.id=j.file_id AND f.status='ready' WHERE j.id=? AND j.project_id=? AND j.status='done'")
    .get(jobId, projectId) as { content_id: number | null; file_id: number; attached: number | null } | undefined;
  if (!j || j.content_id === null) return { ok: false, error: m("Hasil tidak ditemukan.", "Result not found.") };
  if (j.attached !== null) return { ok: false, error: m("Sudah dilampirkan.", "Already attached.") };
  conn.prepare("UPDATE files SET content_id=? WHERE id=? AND project_id=? AND content_id IS NULL").run(j.content_id, j.file_id, projectId);
  return { ok: true, contentId: j.content_id };
}

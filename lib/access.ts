// Batas akses per divisi: staf hanya melihat data agency-nya (NRT atau WPB);
// user dengan agency "ALL" (super admin) melihat keduanya.
// Lead yang agency-nya belum jelas terlihat semua orang supaya bisa dipilah.
import type { DB } from "./db.ts";
import type { Agency } from "./config.ts";

export type Viewer = { agency: Agency | "ALL" };

/** Agency yang boleh dilihat user; null = semua. Dipakai di SQL: `(? IS NULL OR x.agency = ?)`. */
export function scopeOf(u: Viewer): Agency | null {
  return u.agency === "ALL" ? null : u.agency;
}

/** Boleh melihat/mengubah data milik agency ini? `null` hanya sah untuk lead yang belum dipilah. */
export function canAccess(u: Viewer, agency: string | null | undefined, allowUnassigned = false): boolean {
  if (agency == null) return allowUnassigned;
  return u.agency === "ALL" || u.agency === agency;
}

type Kind = "project" | "task" | "content" | "review_link" | "report" | "lead" | "file" | "brand";
const OWNER_SQL: Record<Kind, string> = {
  project: "SELECT agency FROM projects WHERE id=?",
  task: "SELECT p.agency FROM tasks t JOIN projects p ON p.id=t.project_id WHERE t.id=?",
  content: "SELECT p.agency FROM content_items ci JOIN projects p ON p.id=ci.project_id WHERE ci.id=?",
  review_link: "SELECT p.agency FROM review_links r JOIN projects p ON p.id=r.project_id WHERE r.id=?",
  report: "SELECT p.agency FROM reports r JOIN projects p ON p.id=r.project_id WHERE r.id=?",
  lead: "SELECT agency FROM leads WHERE id=?",
  file: "SELECT p.agency FROM files f JOIN projects p ON p.id=f.project_id WHERE f.id=?",
  brand: "SELECT agency FROM brands WHERE id=?",
};

/**
 * Apakah user boleh menyentuh baris ini? Baris yang tidak ada dianggap tidak boleh,
 * jadi pemanggil tidak perlu membedakan "tidak ada" dan "bukan divisinya"
 * (tidak membocorkan keberadaan data divisi lain).
 */
export function canTouch(conn: DB, u: Viewer, kind: Kind, id: number | null): boolean {
  if (!id) return false;
  const row = conn.prepare(OWNER_SQL[kind]).get(id) as { agency: string | null } | undefined;
  if (!row) return false;
  return canAccess(u, row.agency, kind === "lead");
}

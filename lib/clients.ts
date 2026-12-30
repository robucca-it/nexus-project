// Nama klien. Klien tidak punya menu sendiri: dibuat dari formulir proyek baru dan namanya diubah dari
// "Ubah detail proyek". Satu baris klien dipakai bersama oleh semua proyeknya, brand, dan akun media sosial.
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import type { DB } from "./db.ts";
import { canTouch, scopeOf, type Viewer } from "./access.ts";
import { isGeneralClient } from "./workspace.ts";
import { m } from "./i18n.ts";

export const MAX_CLIENT_NAME = 200;

/**
 * Ganti nama klien sebuah proyek; berlaku di semua proyek klien itu. projects = jumlah proyek yang ikut
 * berubah (0 = nama tidak berubah). Klien yang juga dipakai divisi lain hanya boleh diganti super admin.
 * Nama milik klien lain ditolak: dua klien bernama sama akan tertukar saat membuat proyek baru.
 */
export function renameProjectClient(conn: DB, u: Viewer, projectId: number, raw: string | null): { ok: true; projects: number } | { ok: false; error: string } {
  if (!canTouch(conn, u, "project", projectId)) return { ok: false, error: m("Proyek tidak ditemukan.", "Project not found.") };
  const c = conn.prepare("SELECT c.id, c.name FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?").get(projectId) as { id: number; name: string };
  const name = raw?.replace(/\s+/g, " ").trim() ?? "";
  if (name === c.name) return { ok: true, projects: 0 };
  if (!name) return { ok: false, error: m("Nama klien wajib diisi.", "Client name is required.") };
  if (name.length > MAX_CLIENT_NAME) return { ok: false, error: m(`Nama klien maksimal ${MAX_CLIENT_NAME} karakter.`, `The client name can be up to ${MAX_CLIENT_NAME} characters.`) };
  if (isGeneralClient(conn, c.id)) return { ok: false, error: m("Nama klien ruang umum tidak dapat diubah.", "The general workspace client cannot be renamed.") };
  const scope = scopeOf(u);
  if (scope && conn.prepare("SELECT 1 FROM projects WHERE client_id=? AND agency<>?").get(c.id, scope))
    return { ok: false, error: m("Klien ini juga digunakan divisi lain. Hubungi super admin untuk mengubah namanya.", "This client is also used by another division. Contact a super admin to rename it.") };
  if (conn.prepare("SELECT 1 FROM clients WHERE name=? COLLATE NOCASE AND id<>?").get(name, c.id))
    return { ok: false, error: m("Nama klien ini sudah digunakan.", "This client name is already in use.") };
  conn.prepare("UPDATE clients SET name=? WHERE id=?").run(name, c.id);
  return { ok: true, projects: conn.prepare("SELECT COUNT(*) FROM projects WHERE client_id=?").pluck().get(c.id) as number };
}

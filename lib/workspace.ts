// Ruang umum per divisi dan pilihan proyek untuk menu fitur di sidebar.
// Semua fitur (gambar, moodboard, konten, dst.) menyimpan datanya per proyek. Supaya menu fitur
// bisa langsung dipakai tanpa memilih proyek dulu, tiap divisi punya satu proyek "Umum" biasa
// (klien "Internal") yang dibuat saat pertama dibutuhkan. Karena ia proyek biasa, akses per
// divisi, hapus proyek, dan semua fitur berlaku apa adanya tanpa aturan khusus.
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import { createProject, getSetting, setSetting, type DB } from "./db.ts";
import { AGENCIES, ARCHIVED_SQL, type Agency } from "./config.ts";

const projectKey = (agency: Agency) => `general_project_${agency}`;
const CLIENT_KEY = "general_client";
export const GENERAL_CLIENT_NAME = "Internal (tanpa klien)";

function generalClient(conn: DB): number {
  const id = Number(getSetting(conn, CLIENT_KEY));
  if (id && conn.prepare("SELECT 1 FROM clients WHERE id=?").get(id)) return id;
  const created = Number(
    conn.prepare("INSERT INTO clients (name, notes) VALUES (?, ?)").run(GENERAL_CLIENT_NAME, "Dibuat otomatis untuk ruang umum divisi.").lastInsertRowid,
  );
  setSetting(conn, CLIENT_KEY, String(created));
  return created;
}

/** Klien "Internal" milik ruang umum? */
export const isGeneralClient = (conn: DB, clientId: number) => Number(getSetting(conn, CLIENT_KEY)) === clientId;

/** id ruang umum divisi bila sudah ada (dan belum dihapus), tanpa membuatnya. */
export function findGeneralProject(conn: DB, agency: Agency): number | null {
  const id = Number(getSetting(conn, projectKey(agency)));
  return id && conn.prepare("SELECT 1 FROM projects WHERE id=? AND agency=?").get(id, agency) ? id : null;
}

/** id ruang umum divisi; dibuat bila belum ada atau sudah dihapus. */
export function ensureGeneralProject(conn: DB, agency: Agency, userId: number | null = null): number {
  return conn.transaction(() => {
    const found = findGeneralProject(conn, agency);
    if (found) return found;
    const p = createProject(conn, {
      agency,
      clientId: generalClient(conn),
      title: `Umum ${AGENCIES[agency]}`,
      kind: "retainer",
      scope: "Ruang kerja umum divisi untuk pekerjaan yang belum terikat ke proyek klien.",
    });
    conn.prepare("UPDATE projects SET status='berjalan' WHERE id=?").run(p.id);
    setSetting(conn, projectKey(agency), String(p.id), userId);
    return p.id;
  }).immediate();
}

export type SwitchProject = { id: number; client: string; title: string; general: boolean };

/** Proyek divisi untuk pemilih di halaman fitur: ruang umum dulu, lalu yang masih berjalan, terbaru di atas. */
export function switchableProjects(conn: DB, agency: Agency): SwitchProject[] {
  const general = findGeneralProject(conn, agency);
  const rows = conn
    .prepare(`SELECT p.id, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.agency=? ORDER BY p.status IN ${ARCHIVED_SQL}, p.id DESC LIMIT 300`)
    .all(agency) as { id: number; title: string; client: string }[];
  return rows.map((r) => ({ ...r, general: r.id === general })).sort((a, b) => Number(b.general) - Number(a.general));
}

/**
 * Proyek yang dibuka saat menu fitur diklik tanpa memilih proyek: proyek berjalan terbaru
 * (bukan ruang umum); bila divisi belum punya proyek lain, ruang umum (dibuat bila perlu).
 */
export function defaultFeatureProject(conn: DB, agency: Agency, userId: number | null = null): number {
  const general = findGeneralProject(conn, agency);
  const latest = conn
    .prepare(`SELECT id FROM projects WHERE agency=? AND id IS NOT ? AND status NOT IN ${ARCHIVED_SQL} ORDER BY id DESC LIMIT 1`)
    .pluck()
    .get(agency, general) as number | undefined;
  return latest ?? general ?? ensureGeneralProject(conn, agency, userId);
}

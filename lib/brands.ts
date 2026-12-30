// Brand Memory: pengetahuan brand yang dipakai lintas proyek dan lintas anggota tim.
//
// Model data (lib/schema.sql):
// - brand: milik satu divisi. Yang boleh melihat = anggota divisi itu + super admin (lib/access.ts).
// - kartu (brand_entries): satu fakta brand, mis. "Tone of voice". Isinya ada di versi.
// - versi (brand_revisions): setiap perubahan menambah versi baru, isi lama tidak ditimpa.
//   Kartu menunjuk versi terbaru (head) dan versi yang disetujui (verified). AI hanya membaca versi
//   yang disetujui, jadi perubahan atas fakta resmi baru berlaku setelah disetujui.
//
// Setiap fungsi menerima pelaku (Actor) dan memeriksa haknya sendiri: halaman dan action tetap wajib
// memeriksa juga, tetapi lapisan ini tidak bergantung pada itu. Brand, kartu, atau versi yang ada
// tetapi bukan haknya diperlakukan sama dengan yang tidak ada.
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import type { DB } from "./db.ts";
import { canAccess, canTouch, scopeOf } from "./access.ts";
import { AGENCIES, type Agency } from "./config.ts";
import { m, pick } from "./i18n.ts";

export type Actor = { id: number; agency: Agency | "ALL"; role: "admin" | "staff" };
export type Result<T = { id: number }> = ({ ok: true } & T) | { ok: false; error: string };

/**
 * Kategori kartu: Brand Knowledge (PRD 4.1) dan Learning Memory (PRD 4.3, learning). Kunci disimpan di
 * database; label boleh diganti kapan saja. Menambah kategori cukup di sini, tanpa migrasi. Urutan di
 * sini = urutan di prompt AI. hint = contoh isi di kolom kosong kategori inti.
 */
export const BRAND_CATEGORIES: Record<string, { label: string; hint?: string; learning?: true }> = {
  overview: { label: m("Gambaran brand", "Brand overview"), hint: m("Profil brand, produk yang dijual, dan tahun berdiri", "What the brand is, what it sells, and since when") },
  history: { label: m("Sejarah brand", "Brand history") },
  vision_mission: { label: m("Visi dan misi", "Vision and mission") },
  values: { label: m("Nilai brand", "Brand values") },
  personality: { label: m("Kepribadian brand", "Brand personality") },
  positioning: { label: "Positioning", hint: m("Pembeda dari brand lain", "What sets it apart from other brands") },
  usp: { label: m("Keunggulan unik (USP)", "Unique selling proposition (USP)") },
  competitors: { label: m("Kompetitor", "Competitors") },
  target_audience: { label: m("Target audiens", "Target audience"), hint: m("Profil pembeli, usia, dan kebiasaan", "Buyer profile, age, and habits") },
  tone_of_voice: { label: "Tone of voice", hint: m("Gaya bahasa, kata yang digunakan dan dihindari", "Voice, words to use and avoid") },
  communication: { label: m("Panduan komunikasi", "Communication guidelines") },
  marketing_objectives: { label: m("Tujuan pemasaran", "Marketing objectives"), hint: m("Target yang ingin dicapai", "Targets to achieve") },
  products: { label: m("Produk dan layanan", "Products and services"), hint: m("Produk atau layanan utama", "Main products or services") },
  visual_identity: { label: m("Identitas visual", "Visual identity"), hint: m("Warna, tipografi, logo, dan gaya foto", "Colors, typography, logo, and photo style") },
  guidelines: { label: m("Panduan brand", "Brand guidelines") },
  assets: { label: m("Aset brand", "Brand assets") },
  restrictions: { label: m("Larangan dan preferensi", "Restrictions and preferences"), hint: m("Hal yang dilarang dan disukai klien", "What the client prohibits and prefers") },
  decision: { label: m("Keputusan kreatif yang disetujui", "Approved creative decisions"), learning: true },
  client_feedback: { label: m("Masukan klien", "Client feedback"), learning: true },
  lesson: { label: m("Pembelajaran", "Lessons learned"), learning: true },
  rejected_concept: { label: m("Konsep yang ditolak", "Rejected concepts"), learning: true },
};

/** Kategori inti: selalu tampil di halaman brand walau kosong, sesuai urutan ini. Sisanya opsional. */
export const CORE_CATEGORIES = ["overview", "positioning", "target_audience", "products", "tone_of_voice", "visual_identity", "marketing_objectives", "restrictions"];

/** Asal informasi sebuah versi (FR-03). */
export const SOURCE_KINDS = {
  manual: m("Ditulis tim", "Written by the team"),
  dokumen: m("Dokumen", "Document"),
  url: m("Tautan", "Link"),
  klien: m("Dari klien", "From the client"),
  asisten_ai: m("Usulan Sora", "Suggested by Sora"),
} as const;
export type SourceKind = keyof typeof SOURCE_KINDS;

/** Status yang dilihat pengguna, dihitung dari kartu dan versinya (tidak disimpan). menunggu = resmi, tetapi ada perubahan yang belum disetujui. */
export const ENTRY_STATUSES = {
  resmi: m("Terverifikasi", "Verified"),
  menunggu: m("Terverifikasi", "Verified"),
  draf: m("Menunggu persetujuan", "Pending approval"),
  ditolak: m("Ditolak", "Rejected"),
  arsip: m("Diarsipkan", "Archived"),
} as const;
export type EntryStatus = keyof typeof ENTRY_STATUSES;

export const MAX_TITLE = 200;
export const MAX_BODY = 8000;
const MAX_NAME = 100;
const MAX_SOURCE_REF = 500;
const MAX_NOTE = 1000;

const has = (o: object, k: unknown): k is string => typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k);
const tidy = (s: string | null | undefined, max: number) => {
  const t = s?.replace(/\r\n/g, "\n").trim();
  return t ? t.slice(0, max) : null;
};
const NOT_FOUND = m("Brand tidak ditemukan.", "Brand not found.");

/** Menyetujui versi, mengarsipkan kartu, membuat dan mengarsipkan brand: admin divisi pemilik atau super admin. */
export function canManageBrand(u: Actor, brandAgency: string): boolean {
  return u.role === "admin" && canAccess(u, brandAgency);
}

type BrandRow = { id: number; name: string; agency: Agency; client_id: number | null; archived_at: string | null };

function brandFor(conn: DB, u: Actor, brandId: number): BrandRow | null {
  if (!canTouch(conn, u, "brand", brandId)) return null;
  return conn.prepare("SELECT id, name, agency, client_id, archived_at FROM brands WHERE id=?").get(brandId) as BrandRow;
}

// ---------------------------------------------------------------- brand

export type BrandSummary = BrandRow & { client: string | null; verified: number; pending: number; projects: number };

/** Brand yang boleh dilihat pelaku. Arsip hanya bila diminta. */
export function listBrands(conn: DB, u: Actor, o: { archived?: boolean } = {}): BrandSummary[] {
  const scope = scopeOf(u);
  return conn
    .prepare(
      `SELECT b.id, b.name, b.agency, b.client_id, b.archived_at, c.name AS client,
        (SELECT COUNT(*) FROM brand_entries e WHERE e.brand_id=b.id AND e.archived_at IS NULL AND e.verified_revision_id IS NOT NULL) AS verified,
        (SELECT COUNT(*) FROM brand_entries e JOIN brand_revisions r ON r.id=e.head_revision_id
           WHERE e.brand_id=b.id AND e.archived_at IS NULL AND r.decision IS NULL) AS pending,
        (SELECT COUNT(*) FROM projects p WHERE p.brand_id=b.id) AS projects
       FROM brands b LEFT JOIN clients c ON c.id=b.client_id
       WHERE (? IS NULL OR b.agency=?) AND ((b.archived_at IS NULL) = ?)
       ORDER BY b.name COLLATE NOCASE LIMIT 500`,
    )
    .all(scope, scope, o.archived ? 0 : 1) as BrandSummary[];
}

export function getBrand(conn: DB, u: Actor, brandId: number): (BrandRow & { client: string | null }) | null {
  if (!brandFor(conn, u, brandId)) return null;
  return conn
    .prepare("SELECT b.id, b.name, b.agency, b.client_id, b.archived_at, c.name AS client FROM brands b LEFT JOIN clients c ON c.id=b.client_id WHERE b.id=?")
    .get(brandId) as BrandRow & { client: string | null };
}

const isUniqueError = (e: unknown) => e instanceof Error && /UNIQUE/.test(e.message);

function cleanBrand(conn: DB, u: Actor, i: { name: string | null; clientId: number | null }): { name: string; clientId: number | null } | string {
  const name = tidy(i.name?.replace(/\s+/g, " "), MAX_NAME);
  if (!name) return m("Nama brand wajib diisi.", "Brand name is required.");
  if (i.clientId !== null && !clientOptions(conn, u).some((c) => c.id === i.clientId)) return m("Klien tidak ditemukan.", "Client not found.");
  return { name, clientId: i.clientId };
}

export function createBrand(conn: DB, u: Actor, i: { name: string | null; agency: string | null; clientId: number | null }): Result {
  if (!has(AGENCIES, i.agency)) return { ok: false, error: m("Pilih divisi terlebih dahulu.", "Select a division first.") };
  if (!canManageBrand(u, i.agency)) return { ok: false, error: m("Hanya admin divisi ini yang dapat membuat brand.", "Only admins of this division can create brands.") };
  const c = cleanBrand(conn, u, i);
  if (typeof c === "string") return { ok: false, error: c };
  try {
    const info = conn.prepare("INSERT INTO brands (name, agency, client_id, created_by) VALUES (?, ?, ?, ?)").run(c.name, i.agency, c.clientId, u.id);
    return { ok: true, id: Number(info.lastInsertRowid) };
  } catch (e) {
    if (isUniqueError(e)) return { ok: false, error: m("Nama brand ini sudah digunakan di divisi tersebut.", "This brand name is already used in that division.") };
    throw e;
  }
}

/** Ganti nama atau tautan klien. Divisi pemilik tidak bisa dipindah (proyek terhubung memakai divisi yang sama). */
export function updateBrand(conn: DB, u: Actor, brandId: number, i: { name: string | null; clientId: number | null }): Result {
  const b = brandFor(conn, u, brandId);
  if (!b) return { ok: false, error: NOT_FOUND };
  if (!canManageBrand(u, b.agency)) return { ok: false, error: m("Hanya admin divisi ini yang dapat mengubah brand.", "Only admins of this division can edit brands.") };
  const c = cleanBrand(conn, u, i);
  if (typeof c === "string") return { ok: false, error: c };
  try {
    conn.prepare("UPDATE brands SET name=?, client_id=? WHERE id=?").run(c.name, c.clientId, brandId);
    return { ok: true, id: brandId };
  } catch (e) {
    if (isUniqueError(e)) return { ok: false, error: m("Nama brand ini sudah digunakan di divisi tersebut.", "This brand name is already used in that division.") };
    throw e;
  }
}

/** Arsipkan (archived = true) atau aktifkan lagi. Brand yang diarsipkan tidak dibaca AI dan tidak bisa disunting. */
export function setBrandArchived(conn: DB, u: Actor, brandId: number, archived: boolean): Result {
  const b = brandFor(conn, u, brandId);
  if (!b) return { ok: false, error: NOT_FOUND };
  if (!canManageBrand(u, b.agency)) return { ok: false, error: m("Hanya admin divisi ini yang dapat mengarsipkan brand.", "Only admins of this division can archive brands.") };
  conn.prepare(`UPDATE brands SET archived_at = ${archived ? "COALESCE(archived_at, datetime('now'))" : "NULL"} WHERE id=?`).run(brandId);
  return { ok: true, id: brandId };
}

// ---------------------------------------------------------------- proyek

/**
 * Hubungkan proyek ke brand (brandId null = lepaskan). Brand harus milik divisi yang sama dengan
 * proyeknya dan masih aktif, dan pelaku harus berhak atas keduanya. Tanpa syarat ini, proyek bisa
 * ditempel ke brand divisi lain untuk membaca Brand Memory-nya lewat asisten proyek.
 */
export function setProjectBrand(conn: DB, u: Actor, projectId: number, brandId: number | null): Result {
  if (!canTouch(conn, u, "project", projectId)) return { ok: false, error: m("Proyek tidak ditemukan.", "Project not found.") };
  if (brandId !== null) {
    const b = brandFor(conn, u, brandId);
    if (!b) return { ok: false, error: NOT_FOUND };
    if (b.archived_at) return { ok: false, error: m("Brand ini sudah diarsipkan.", "This brand is archived.") };
    const agency = conn.prepare("SELECT agency FROM projects WHERE id=?").pluck().get(projectId);
    if (agency !== b.agency) return { ok: false, error: m("Brand dan proyek harus berada dalam divisi yang sama.", "The brand and project must belong to the same division.") };
  }
  conn.prepare("UPDATE projects SET brand_id=? WHERE id=?").run(brandId, projectId);
  return { ok: true, id: projectId };
}

export type BrandProject = { id: number; code: string; title: string; status: string; client: string };

export function brandProjects(conn: DB, u: Actor, brandId: number): BrandProject[] {
  if (!brandFor(conn, u, brandId)) return [];
  return conn.prepare("SELECT p.id, p.code, p.title, p.status, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.brand_id=? ORDER BY p.id DESC LIMIT 200").all(brandId) as BrandProject[];
}

// ---------------------------------------------------------------- kartu dan versi

export type RevisionInput = {
  title: string | null;
  body: string | null;
  sourceKind: string | null;
  sourceRef?: string | null;
  note?: string | null;
  aiGenerated?: boolean;
};
type CleanRevision = { title: string; body: string; sourceKind: SourceKind; sourceRef: string | null; note: string | null; ai: 0 | 1 };

function cleanRevision(i: RevisionInput): CleanRevision | string {
  const title = tidy(i.title?.replace(/\s+/g, " "), MAX_TITLE + 1);
  const body = tidy(i.body, MAX_BODY + 1);
  if (!title) return m("Judul wajib diisi.", "Title is required.");
  if (title.length > MAX_TITLE) return m(`Judul maksimal ${MAX_TITLE} karakter.`, `The title can be up to ${MAX_TITLE} characters.`);
  if (!body) return m("Isi wajib diisi.", "Content is required.");
  if (body.length > MAX_BODY) return m(`Isi maksimal ${MAX_BODY.toLocaleString("id-ID")} karakter. Bagi menjadi beberapa kartu.`, `Content can be up to ${MAX_BODY.toLocaleString("en-US")} characters. Split it into several cards.`);
  if (!has(SOURCE_KINDS, i.sourceKind)) return m("Pilih sumber terlebih dahulu.", "Select a source first.");
  return {
    title,
    body,
    sourceKind: i.sourceKind as SourceKind,
    sourceRef: tidy(i.sourceRef, MAX_SOURCE_REF),
    note: tidy(i.note, MAX_NOTE),
    ai: i.aiGenerated ? 1 : 0,
  };
}

function insertRevision(conn: DB, u: Actor, entryId: number, brandId: number, base: number | null, r: CleanRevision): number {
  return Number(
    conn
      .prepare(
        `INSERT INTO brand_revisions (entry_id, brand_id, base_revision_id, title, body, source_kind, source_ref, note, ai_generated, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(entryId, brandId, base, r.title, r.body, r.sourceKind, r.sourceRef, r.note, r.ai, u.id).lastInsertRowid,
  );
}

const NOT_ADMIN = m("Hanya admin divisi ini yang dapat memverifikasi kartu.", "Only admins of this division can verify cards.");

/** Judul bawaan kartu baru: nama kategorinya, diberi nomor bila kategori itu sudah punya kartu. */
function defaultTitle(conn: DB, brandId: number, category: string): string {
  const n = conn.prepare("SELECT COUNT(*) FROM brand_entries WHERE brand_id=? AND category=? AND archived_at IS NULL").pluck().get(brandId, category) as number;
  return `${pick(BRAND_CATEGORIES[category].label, "id")}${n ? ` ${n + 1}` : ""}`;
}

/** Nama kategori sebelum istilahnya diseragamkan; masih menjadi judul kartu lama. */
const OLD_DEFAULT_TITLES: Record<string, string> = { marketing_objectives: "Tujuan marketing", decision: "Keputusan kreatif disetujui", lesson: "Pelajaran" };

/** Judul untuk tampilan: judul bawaan (nama kategori, tersimpan dalam bahasa Indonesia) ikut bahasa pembaca. */
export function entryTitle(category: string, title: string): string {
  const label = BRAND_CATEGORIES[category]?.label;
  if (!label) return title;
  for (const base of [pick(label, "id"), OLD_DEFAULT_TITLES[category]]) {
    if (base && title.startsWith(base) && /^( \d+)?$/.test(title.slice(base.length))) return `${label}${title.slice(base.length)}`;
  }
  return title;
}

/**
 * Kartu baru. Tanpa judul, judulnya nama kategori. Versi pertamanya menunggu persetujuan, kecuali
 * official = true (hanya admin divisi): langsung resmi, dicatat sebagai keputusan admin itu.
 */
export function createEntry(conn: DB, u: Actor, brandId: number, category: string | null, i: RevisionInput, official = false): Result<{ id: number; revisionId: number }> {
  const b = brandFor(conn, u, brandId);
  if (!b) return { ok: false, error: NOT_FOUND };
  if (b.archived_at) return { ok: false, error: m("Brand ini sudah diarsipkan.", "This brand is archived.") };
  if (!has(BRAND_CATEGORIES, category)) return { ok: false, error: m("Pilih kategori terlebih dahulu.", "Select a category first.") };
  if (official && !canManageBrand(u, b.agency)) return { ok: false, error: NOT_ADMIN };
  const r = cleanRevision({ ...i, title: i.title?.trim() || defaultTitle(conn, brandId, category) });
  if (typeof r === "string") return { ok: false, error: r };
  return conn.transaction((): Result<{ id: number; revisionId: number }> => {
    const id = Number(conn.prepare("INSERT INTO brand_entries (brand_id, category) VALUES (?, ?)").run(brandId, category).lastInsertRowid);
    const revisionId = insertRevision(conn, u, id, brandId, null, r);
    conn.prepare("UPDATE brand_entries SET head_revision_id=? WHERE id=?").run(revisionId, id);
    if (official) makeOfficial(conn, u, id, revisionId);
    return { ok: true, id, revisionId };
  })();
}

type EntryRow = { id: number; brand_id: number; category: string; head_revision_id: number; verified_revision_id: number | null; archived_at: string | null; agency: Agency; brand_archived: string | null };

/** Kartu beserta divisi brand-nya, hanya bila pelaku berhak atas brand itu. */
function entryFor(conn: DB, u: Actor, entryId: number): EntryRow | null {
  const e = conn
    .prepare(
      `SELECT e.id, e.brand_id, e.category, e.head_revision_id, e.verified_revision_id, e.archived_at, b.agency, b.archived_at AS brand_archived
       FROM brand_entries e JOIN brands b ON b.id=e.brand_id WHERE e.id=?`,
    )
    .get(entryId) as EntryRow | undefined;
  return e && canAccess(u, e.agency) ? e : null;
}

/**
 * Usulkan perubahan isi kartu. baseRevisionId = versi yang dibuka penyunting; bila orang lain sudah
 * menyimpan versi lebih baru, perubahan ditolak supaya tidak menimpa tanpa sadar. Versi menunggu yang
 * tergantikan ditandai "diganti". Versi yang disetujui tetap dipakai AI sampai versi baru disetujui.
 * Tanpa judul, judul lama dipakai. official = true (hanya admin divisi): versi baru langsung resmi.
 */
export function proposeRevision(conn: DB, u: Actor, entryId: number, baseRevisionId: number | null, i: RevisionInput, official = false): Result | { ok: false; error: string; conflict: true } {
  return conn.transaction((): Result | { ok: false; error: string; conflict: true } => {
    const e = entryFor(conn, u, entryId);
    if (!e) return { ok: false, error: m("Kartu tidak ditemukan.", "Card not found.") };
    if (official && !canManageBrand(u, e.agency)) return { ok: false, error: NOT_ADMIN };
    const title = i.title?.trim() || (conn.prepare("SELECT title FROM brand_revisions WHERE id=?").pluck().get(e.head_revision_id) as string);
    const r = cleanRevision({ ...i, title });
    if (typeof r === "string") return { ok: false, error: r };
    if (e.brand_archived) return { ok: false, error: m("Brand ini sudah diarsipkan.", "This brand is archived.") };
    if (e.archived_at) return { ok: false, error: m("Kartu ini diarsipkan. Aktifkan kembali sebelum mengubahnya.", "This card is archived. Reactivate it before editing.") };
    if (baseRevisionId !== e.head_revision_id) return { ok: false, error: m("Kartu ini baru saja diubah oleh pengguna lain.", "This card was just changed by another user."), conflict: true };
    conn.prepare("UPDATE brand_revisions SET decision='diganti', decided_by=?, decided_at=datetime('now') WHERE entry_id=? AND decision IS NULL").run(u.id, entryId);
    const id = insertRevision(conn, u, entryId, e.brand_id, baseRevisionId, r);
    conn.prepare("UPDATE brand_entries SET head_revision_id=? WHERE id=?").run(id, entryId);
    if (official) makeOfficial(conn, u, entryId, id);
    return { ok: true, id };
  }).immediate();
}

type PendingRow = { id: number; entry_id: number; decision: string | null; head_revision_id: number; verified_revision_id: number | null; agency: Agency; entry_archived: string | null; brand_archived: string | null };

function pendingFor(conn: DB, u: Actor, revisionId: number): PendingRow | { error: string } {
  const r = conn
    .prepare(
      `SELECT r.id, r.entry_id, r.decision, e.head_revision_id, e.verified_revision_id, b.agency, e.archived_at AS entry_archived, b.archived_at AS brand_archived
       FROM brand_revisions r JOIN brand_entries e ON e.id=r.entry_id JOIN brands b ON b.id=e.brand_id WHERE r.id=?`,
    )
    .get(revisionId) as PendingRow | undefined;
  if (!r || !canAccess(u, r.agency)) return { error: m("Usulan tidak ditemukan.", "Suggestion not found.") };
  if (!canManageBrand(u, r.agency)) return { error: m("Hanya admin divisi ini yang dapat memberikan persetujuan.", "Only admins of this division can approve.") };
  if (r.decision !== null || r.head_revision_id !== r.id) return { error: m("Usulan ini sudah diputuskan atau telah memiliki versi baru.", "This suggestion has already been decided or has a newer version.") };
  if (r.entry_archived || r.brand_archived) return { error: m("Kartu atau brand ini sudah diarsipkan.", "This card or brand is archived.") };
  return r;
}

/** Tandai sebuah versi disetujui dan jadikan versi resmi kartunya. Hak dan keadaan kartu dicek pemanggil. */
function makeOfficial(conn: DB, u: Actor, entryId: number, revisionId: number): void {
  conn.prepare("UPDATE brand_revisions SET decision='disetujui', decided_by=?, decided_at=datetime('now') WHERE id=?").run(u.id, revisionId);
  conn.prepare("UPDATE brand_entries SET verified_revision_id=? WHERE id=?").run(revisionId, entryId);
}

/** Setujui versi terbaru sebuah kartu: mulai saat ini versi inilah yang dibaca AI. */
export function approveRevision(conn: DB, u: Actor, revisionId: number): Result {
  return conn.transaction((): Result => {
    const r = pendingFor(conn, u, revisionId);
    if ("error" in r) return { ok: false, error: r.error };
    makeOfficial(conn, u, r.entry_id, revisionId);
    return { ok: true, id: revisionId };
  }).immediate();
}

/**
 * Tolak versi terbaru. Bila kartunya pernah disetujui, kartu kembali ke versi resmi itu (penyuntingan
 * berikutnya mulai dari sana). Bila belum pernah, kartu berstatus Ditolak dan tidak dibaca AI.
 */
export function rejectRevision(conn: DB, u: Actor, revisionId: number): Result {
  return conn.transaction((): Result => {
    const r = pendingFor(conn, u, revisionId);
    if ("error" in r) return { ok: false, error: r.error };
    conn.prepare("UPDATE brand_revisions SET decision='ditolak', decided_by=?, decided_at=datetime('now') WHERE id=?").run(u.id, revisionId);
    if (r.verified_revision_id !== null) conn.prepare("UPDATE brand_entries SET head_revision_id=? WHERE id=?").run(r.verified_revision_id, r.entry_id);
    return { ok: true, id: revisionId };
  }).immediate();
}

/** Arsipkan kartu (tidak dibaca AI, riwayat tetap ada) atau aktifkan lagi. */
export function setEntryArchived(conn: DB, u: Actor, entryId: number, archived: boolean): Result {
  const e = entryFor(conn, u, entryId);
  if (!e) return { ok: false, error: m("Kartu tidak ditemukan.", "Card not found.") };
  if (!canManageBrand(u, e.agency)) return { ok: false, error: m("Hanya admin divisi ini yang dapat mengarsipkan kartu.", "Only admins of this division can archive cards.") };
  conn.prepare(`UPDATE brand_entries SET archived_at = ${archived ? "COALESCE(archived_at, datetime('now'))" : "NULL"} WHERE id=?`).run(entryId);
  return { ok: true, id: entryId };
}

// ---------------------------------------------------------------- membaca

export type Revision = {
  id: number;
  title: string;
  body: string;
  source_kind: SourceKind;
  source_ref: string | null;
  note: string | null;
  ai_generated: number;
  author: string | null;
  created_at: string;
  decision: "disetujui" | "ditolak" | "diganti" | null;
  decider: string | null;
  decided_at: string | null;
};

// Waktu ditampilkan dalam WIB; kolom tersimpan dalam UTC.
const REVISION_COLS = `r.id, r.title, r.body, r.source_kind, r.source_ref, r.note, r.ai_generated, cu.name AS author,
  strftime('%Y-%m-%d %H:%M', r.created_at, '+7 hours') AS created_at, r.decision, du.name AS decider,
  strftime('%Y-%m-%d %H:%M', r.decided_at, '+7 hours') AS decided_at`;
const REVISION_JOINS = "LEFT JOIN users cu ON cu.id=r.created_by LEFT JOIN users du ON du.id=r.decided_by";

export type Entry = { id: number; category: string; status: EntryStatus; head: Revision; verified: Revision | null };

export function entryStatus(e: { archived_at: string | null; verified_revision_id: number | null; head_revision_id: number }, headDecision: string | null): EntryStatus {
  if (e.archived_at) return "arsip";
  if (headDecision === "ditolak") return "ditolak";
  if (e.verified_revision_id === null) return "draf";
  return e.verified_revision_id === e.head_revision_id ? "resmi" : "menunggu";
}

/** Semua kartu brand (termasuk arsip), dengan versi terbaru dan versi resminya. */
export function listEntries(conn: DB, u: Actor, brandId: number): Entry[] {
  if (!brandFor(conn, u, brandId)) return [];
  const rows = conn
    .prepare("SELECT id, category, head_revision_id, verified_revision_id, archived_at FROM brand_entries WHERE brand_id=? ORDER BY id")
    .all(brandId) as { id: number; category: string; head_revision_id: number; verified_revision_id: number | null; archived_at: string | null }[];
  const revs = new Map(
    (conn.prepare(`SELECT ${REVISION_COLS} FROM brand_revisions r ${REVISION_JOINS} WHERE r.brand_id=? AND r.id IN (SELECT head_revision_id FROM brand_entries WHERE brand_id=? UNION SELECT verified_revision_id FROM brand_entries WHERE brand_id=?)`).all(brandId, brandId, brandId) as Revision[]).map((r) => [r.id, r]),
  );
  return rows.flatMap((e) => {
    const head = revs.get(e.head_revision_id);
    if (!head) return [];
    const verified = e.verified_revision_id !== null ? (revs.get(e.verified_revision_id) ?? null) : null;
    return [{ id: e.id, category: e.category, status: entryStatus(e, head.decision), head, verified }];
  });
}

/** Riwayat lengkap satu kartu, terbaru dulu (FR-10). */
export function entryHistory(conn: DB, u: Actor, entryId: number): Revision[] {
  if (!entryFor(conn, u, entryId)) return [];
  return conn.prepare(`SELECT ${REVISION_COLS} FROM brand_revisions r ${REVISION_JOINS} WHERE r.entry_id=? ORDER BY r.id DESC`).all(entryId) as Revision[];
}

export type PendingRevision = Revision & { entry_id: number; category: string; current: Revision | null };

/** Versi terbaru satu brand yang belum diputuskan, dengan versi resmi untuk dibandingkan. */
export function pendingRevisions(conn: DB, u: Actor, brandId: number): PendingRevision[] {
  return listEntries(conn, u, brandId)
    .filter((e) => e.status === "draf" || e.status === "menunggu")
    .map((e) => ({ ...e.head, entry_id: e.id, category: e.category, current: e.verified }));
}

export type QueuedRevision = PendingRevision & { brand_id: number; brand: string; agency: Agency; author_id: number | null };

const QUEUE = `FROM brand_entries e JOIN brands b ON b.id=e.brand_id JOIN brand_revisions r ON r.id=e.head_revision_id
  WHERE r.decision IS NULL AND e.archived_at IS NULL AND b.archived_at IS NULL AND (? IS NULL OR b.agency=?)`;

/**
 * Antrean usulan semua brand yang masih aktif untuk halaman Persetujuan, terlama dulu. Admin: semua
 * usulan di divisinya (super admin: semua divisi). Staf: usulannya sendiri, untuk dilihat saja.
 */
export function brandQueue(conn: DB, u: Actor, limit = 100): QueuedRevision[] {
  const scope = scopeOf(u);
  const mine = u.role === "admin" ? null : u.id;
  const rows = conn
    .prepare(`SELECT e.id AS entry_id, e.category, e.verified_revision_id, b.id AS brand_id, b.name AS brand, b.agency, r.created_by AS author_id, r.id AS rid ${QUEUE} AND (? IS NULL OR r.created_by=?) ORDER BY r.id LIMIT ?`)
    .all(scope, scope, mine, mine, limit) as { entry_id: number; category: string; verified_revision_id: number | null; brand_id: number; brand: string; agency: Agency; author_id: number | null; rid: number }[];
  const rev = conn.prepare(`SELECT ${REVISION_COLS} FROM brand_revisions r ${REVISION_JOINS} WHERE r.id=?`);
  return rows.map(({ rid, verified_revision_id, ...e }) => ({
    ...(rev.get(rid) as Revision),
    ...e,
    current: verified_revision_id !== null ? ((rev.get(verified_revision_id) as Revision | undefined) ?? null) : null,
  }));
}

/** Jumlah usulan brand yang bisa diputuskan user ini, untuk tanda di sidebar. Staf selalu 0. */
export function brandQueueCount(conn: DB, u: Actor): number {
  if (u.role !== "admin") return 0;
  const scope = scopeOf(u);
  return conn.prepare(`SELECT COUNT(*) ${QUEUE}`).pluck().get(scope, scope) as number;
}

export type VerifiedFact = { category: string; title: string; body: string; source_kind: SourceKind; source_ref: string | null; approved_on: string };

/**
 * Pengetahuan resmi brand untuk AI: hanya versi yang disetujui, dari kartu dan brand yang tidak
 * diarsipkan. Dirangkai untuk AI oleh brandContext().
 */
export function verifiedFacts(conn: DB, u: Actor, brandId: number): VerifiedFact[] {
  const b = brandFor(conn, u, brandId);
  if (!b || b.archived_at) return [];
  return conn
    .prepare(
      `SELECT e.category, r.title, r.body, r.source_kind, r.source_ref, strftime('%Y-%m-%d', r.decided_at, '+7 hours') AS approved_on
       FROM brand_entries e JOIN brand_revisions r ON r.id=e.verified_revision_id AND r.brand_id=e.brand_id
       WHERE e.brand_id=? AND e.archived_at IS NULL ORDER BY e.category, e.id`,
    )
    .all(brandId) as VerifiedFact[];
}

/**
 * Batas panjang blok brand yang dikirim ke AI. Sekitar 6.000 token (rencana fase 1): teks
 * Indonesia kira-kira 3 sampai 4 karakter per token, jadi 20.000 karakter memberi ruang aman.
 */
export const MAX_BRAND_CONTEXT_CHARS = 20_000;

export type BrandContext = { brandId: number; name: string; text: string; used: number; omitted: string[]; missing: string[] };

/** Teks kartu tidak boleh menutup tag <brand> di prompt (isi kartu adalah data, bukan instruksi). */
const neutralize = (s: string) => s.replace(/<\/?brand\b/gi, (m) => m.replace("<", "‹"));

/**
 * Blok pengetahuan brand untuk asisten AI: hanya versi resmi dari kartu dan brand yang tidak
 * diarsipkan, ditambah daftar kategori yang belum punya kartu resmi supaya AI bisa mengatakan
 * terus terang bahwa informasinya belum tersedia. Kartu yang tidak muat dalam batas panjang
 * dilewati dan disebut judulnya. null = tidak ada brand yang bisa dipakai (tanpa akses, diarsipkan).
 */
export function brandContext(conn: DB, u: Actor, brandId: number): BrandContext | null {
  const b = brandFor(conn, u, brandId);
  if (!b || b.archived_at) return null;
  const facts = verifiedFacts(conn, u, brandId);
  const order = Object.keys(BRAND_CATEGORIES);
  facts.sort((x, y) => order.indexOf(x.category) - order.indexOf(y.category));
  const have = new Set(facts.map((f) => f.category));
  const missing = order.filter((k) => !BRAND_CATEGORIES[k].learning && !have.has(k)).map((k) => pick(BRAND_CATEGORIES[k].label, "id"));
  const parts: string[] = [];
  const omitted: string[] = [];
  let size = 0;
  for (const f of facts) {
    const src = `${SOURCE_KINDS[f.source_kind] ?? f.source_kind}${f.source_ref ? `: ${f.source_ref}` : ""}`;
    const block = `[${BRAND_CATEGORIES[f.category]?.label ?? f.category}] ${f.title}\n${f.body}\n(Sumber: ${src}. Disetujui ${f.approved_on}.)`;
    if (size + block.length > MAX_BRAND_CONTEXT_CHARS) {
      omitted.push(f.title);
      continue;
    }
    parts.push(block);
    size += block.length + 2;
  }
  const lines = [`Brand: ${b.name}`];
  lines.push(parts.length ? `Pengetahuan resmi (sudah disetujui tim):\n\n${parts.join("\n\n")}` : "Pengetahuan resmi: belum ada kartu yang disetujui.");
  if (omitted.length) lines.push(`Kartu resmi yang tidak dimuat karena batas panjang: ${omitted.join("; ")}.`);
  if (missing.length) lines.push(`Belum tersedia (belum ada kartu resmi): ${missing.join(", ")}.`);
  return { brandId: b.id, name: b.name, text: neutralize(pick(lines.join("\n\n"), "id")), used: parts.length, omitted, missing };
}

// ---------------------------------------------------------------- usulan memori dari AI

/** Paling banyak usulan yang disimpan dari satu permintaan, supaya antrean tetap bisa ditinjau. */
export const MAX_AI_PROPOSALS = 5;
/** Untuk usulan dari dokumen: paling banyak satu kartu per kategori pengetahuan (tanpa pembelajaran). */
export const DOC_CATEGORIES = Object.keys(BRAND_CATEGORIES).filter((k) => !BRAND_CATEGORIES[k].learning);

export type ProposalTarget = { id: number; category: string; title: string; body: string };

/**
 * Kartu resmi yang boleh diubah lewat usulan AI: hanya kartu yang versi terbarunya resmi (tidak
 * ada perubahan lain yang sedang menunggu), supaya usulan AI tidak menggantikan suntingan orang.
 */
export function proposalTargets(conn: DB, u: Actor, brandId: number): ProposalTarget[] {
  const b = brandFor(conn, u, brandId);
  if (!b || b.archived_at) return [];
  return conn
    .prepare(
      `SELECT e.id, e.category, r.title, r.body FROM brand_entries e JOIN brand_revisions r ON r.id=e.verified_revision_id
       WHERE e.brand_id=? AND e.archived_at IS NULL AND e.head_revision_id=e.verified_revision_id ORDER BY e.id LIMIT 200`,
    )
    .all(brandId) as ProposalTarget[];
}

export type MemoryProposal = { entryId: number | null; category: string; title: string; body: string; reason: string | null };
type SavedProposals = { created: number; revised: number; skipped: string[] };

/**
 * Simpan usulan AI sebagai draf atau perubahan yang menunggu persetujuan (tidak pernah langsung
 * resmi). Usulan untuk kartu yang tidak ada di proposalTargets dilewati, bukan dialihkan.
 */
export function saveAiProposals(conn: DB, u: Actor, brandId: number, proposals: MemoryProposal[], source: string): SavedProposals {
  const out: SavedProposals = { created: 0, revised: 0, skipped: [] };
  const targets = new Map(proposalTargets(conn, u, brandId).map((t) => [t.id, t]));
  for (const p of proposals.slice(0, MAX_AI_PROPOSALS)) {
    const input: RevisionInput = { title: p.title, body: p.body, sourceKind: "asisten_ai", sourceRef: source, note: p.reason, aiGenerated: true };
    if (p.entryId !== null) {
      const t = targets.get(p.entryId);
      if (!t) {
        out.skipped.push(m(`${p.title} (kartu sedang diubah atau tidak ditemukan)`, `${p.title} (the card is being edited or was not found)`));
        continue;
      }
      const head = conn.prepare("SELECT head_revision_id FROM brand_entries WHERE id=?").pluck().get(t.id) as number;
      const r = proposeRevision(conn, u, t.id, head, input);
      if (r.ok) out.revised++;
      else out.skipped.push(`${p.title} (${r.error})`);
    } else {
      const r = createEntry(conn, u, brandId, p.category, input);
      if (r.ok) out.created++;
      else out.skipped.push(`${p.title} (${r.error})`);
    }
  }
  return out;
}

/**
 * Simpan kartu yang disusun AI dari dokumen (company profile, brand guideline). Selalu menunggu
 * persetujuan, siapa pun yang mengunggah. Satu kartu per kategori: kategori kosong mendapat kartu
 * baru, kategori yang punya satu kartu resmi mendapat usulan perubahan. Kategori yang kartunya sedang
 * menunggu atau punya beberapa kartu dilewati, jadi dokumen yang sama aman diunggah dua kali.
 */
export function saveDocumentCards(conn: DB, u: Actor, brandId: number, cards: { category: string; body: string; source: string }[]): SavedProposals {
  const out: SavedProposals = { created: 0, revised: 0, skipped: [] };
  return conn.transaction((): SavedProposals => {
    const seen = new Set<string>();
    for (const c of cards) {
      if (!DOC_CATEGORIES.includes(c.category) || seen.has(c.category)) continue;
      seen.add(c.category);
      const { label } = BRAND_CATEGORIES[c.category];
      const live = listEntries(conn, u, brandId).filter((e) => e.category === c.category && e.status !== "arsip" && e.status !== "ditolak");
      const input: RevisionInput = { title: null, body: c.body, sourceKind: "dokumen", sourceRef: c.source, aiGenerated: true };
      const [e] = live;
      if (live.length > 1 || (e && e.status !== "resmi")) {
        out.skipped.push(`${label} (${live.length > 1 ? m("memiliki beberapa kartu", "has several cards") : m("masih ada yang menunggu persetujuan", "one is still pending approval")})`);
        continue;
      }
      if (e && e.head.body.trim() === c.body.trim()) continue;
      const r = e ? proposeRevision(conn, u, e.id, e.head.id, input) : createEntry(conn, u, brandId, c.category, input);
      if (!r.ok) out.skipped.push(`${label} (${r.error})`);
      else if (e) out.revised++;
      else out.created++;
    }
    return out;
  }).immediate();
}

/** Proyek divisi brand ini yang belum punya brand, untuk dipilih di tab Proyek. */
export function linkableProjects(conn: DB, u: Actor, brandId: number): BrandProject[] {
  const b = brandFor(conn, u, brandId);
  if (!b || b.archived_at) return [];
  return conn
    .prepare("SELECT p.id, p.code, p.title, p.status, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.agency=? AND p.brand_id IS NULL ORDER BY p.id DESC LIMIT 300")
    .all(b.agency) as BrandProject[];
}

/** Brand sebuah proyek untuk label di halaman fitur; null = belum terhubung (atau di luar divisi user). */
export function projectBrand(conn: DB, u: Actor, projectId: number): { id: number; name: string; archived: boolean; /** Jumlah kartu resmi; 0 = belum ada yang bisa dipakai AI. */ verified: number } | null {
  const scope = scopeOf(u);
  const b = conn
    .prepare("SELECT b.id, b.name, b.archived_at, (SELECT COUNT(*) FROM brand_entries e WHERE e.brand_id=b.id AND e.archived_at IS NULL AND e.verified_revision_id IS NOT NULL) AS verified FROM projects p JOIN brands b ON b.id=p.brand_id WHERE p.id=? AND (? IS NULL OR b.agency=?)")
    .get(projectId, scope, scope) as { id: number; name: string; archived_at: string | null; verified: number } | undefined;
  return b ? { id: b.id, name: b.name, archived: b.archived_at !== null, verified: b.verified } : null;
}

/** Brand aktif yang bisa dipilih untuk satu proyek: divisi yang sama dengan proyeknya. */
export function brandOptionsFor(conn: DB, u: Actor, projectAgency: Agency): { id: number; name: string }[] {
  if (!canAccess(u, projectAgency)) return [];
  return conn
    .prepare("SELECT id, name FROM brands WHERE agency=? AND archived_at IS NULL ORDER BY name COLLATE NOCASE LIMIT 500")
    .all(projectAgency) as { id: number; name: string }[];
}

/** Brand aktif milik klien di satu divisi: ditautkan langsung ke klien, atau dipakai salah satu proyeknya. */
const CLIENT_BRANDS = `
  SELECT b.id, b.name, b.agency, b.client_id AS client FROM brands b WHERE b.archived_at IS NULL AND b.client_id IS NOT NULL
  UNION
  SELECT b.id, b.name, b.agency, p.client_id FROM brands b JOIN projects p ON p.brand_id=b.id WHERE b.archived_at IS NULL`;

/** Klien dan brand-nya untuk formulir proyek baru. Hanya brand dari divisi yang boleh dilihat pelaku. */
export function clientBrandOptions(conn: DB, u: Actor): { name: string; brands: { id: number; agency: Agency }[] }[] {
  const scope = scopeOf(u);
  const links = conn.prepare(`SELECT id, agency, client FROM (${CLIENT_BRANDS}) WHERE ? IS NULL OR agency=?`).all(scope, scope) as { id: number; agency: Agency; client: number }[];
  return clientOptions(conn, u).map((c) => ({ name: c.name, brands: links.filter((l) => l.client === c.id).map(({ id, agency }) => ({ id, agency })) }));
}

/**
 * Brand untuk proyek baru tanpa pilihan brand: brand milik kliennya, atau brand baru bernama sama
 * dengan klien. Staf juga boleh, karena brand baru masih kosong; isinya tetap menunggu persetujuan admin.
 * Klien dengan beberapa brand ditolak supaya tidak ditebak. id null = brand bernama sama ada di arsip.
 */
export function brandForClient(conn: DB, u: Actor, agency: Agency, clientId: number): Result<{ id: number | null; created: string | null }> {
  if (!canAccess(u, agency)) return { ok: false, error: NOT_FOUND };
  const own = conn.prepare(`SELECT id FROM (${CLIENT_BRANDS}) WHERE client=? AND agency=?`).pluck().all(clientId, agency) as number[];
  if (own.length > 1) return { ok: false, error: m("Klien ini memiliki beberapa brand. Pilih salah satu.", "This client has several brands. Select one.") };
  if (own.length === 1) return { ok: true, id: own[0], created: null };
  const name = tidy((conn.prepare("SELECT name FROM clients WHERE id=?").pluck().get(clientId) as string | undefined)?.replace(/\s+/g, " "), MAX_NAME);
  if (!name) return { ok: false, error: m("Klien tidak ditemukan.", "Client not found.") };
  const same = conn.prepare("SELECT id, archived_at FROM brands WHERE agency=? AND name=? COLLATE NOCASE").get(agency, name) as { id: number; archived_at: string | null } | undefined;
  if (same) return { ok: true, id: same.archived_at ? null : same.id, created: null };
  const info = conn.prepare("INSERT INTO brands (name, agency, client_id, created_by) VALUES (?, ?, ?, ?)").run(name, agency, clientId, u.id);
  return { ok: true, id: Number(info.lastInsertRowid), created: name };
}

/**
 * Klien yang boleh ditautkan ke brand oleh pelaku: klien yang punya proyek di divisinya (super admin:
 * semua). Tabel klien tidak punya divisi, jadi ini mencegah nama klien divisi lain ikut terlihat.
 */
export function clientOptions(conn: DB, u: Actor): { id: number; name: string }[] {
  const scope = scopeOf(u);
  return conn
    .prepare(
      `SELECT c.id, c.name FROM clients c
       WHERE ? IS NULL OR EXISTS (SELECT 1 FROM projects p WHERE p.client_id=c.id AND p.agency=?)
       ORDER BY c.name COLLATE NOCASE LIMIT 500`,
    )
    .all(scope, scope) as { id: number; name: string }[];
}

/** Kategori inti yang sudah punya kartu resmi. */
export function completeness(entries: Entry[]): { filled: number; total: number; missing: string[] } {
  const done = new Set(entries.filter((e) => e.verified && e.status !== "arsip").map((e) => e.category));
  const missing = CORE_CATEGORIES.filter((k) => !done.has(k));
  return { filled: CORE_CATEGORIES.length - missing.length, total: CORE_CATEGORIES.length, missing };
}

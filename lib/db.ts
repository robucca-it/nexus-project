import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { formatProjectCode, nextSeq } from "./codes.ts";
import type { Agency } from "./config.ts";

export type DB = Database.Database;

export function openDb(file: string): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  const schema = fs.readFileSync(path.join(process.cwd(), "lib", "schema.sql"), "utf8");
  db.exec(schema);
  migrate(db);
  return db;
}

// Kolom yang ditambahkan setelah v0.1. SQLite tidak punya "ADD COLUMN IF NOT EXISTS",
// jadi cek dulu lewat table_info. ADD COLUMN dengan default konstan aman untuk data lama.
const ADDED_COLUMNS: [table: string, column: string, ddl: string][] = [
  ["content_items", "hook", "TEXT"],
  ["content_items", "script", "TEXT"],
  ["content_items", "caption_alts", "TEXT"],
  ["content_items", "hashtags", "TEXT"],
  ["content_items", "cta", "TEXT"],
  ["content_items", "shot_list", "TEXT"],
  ["content_items", "package_ai", "INTEGER NOT NULL DEFAULT 0"],
  ["content_items", "revision_todo", "TEXT"],
  // Sesi yang dibuat sebelum waktu ini (detik epoch) ditolak: diisi saat password diganti.
  ["users", "sessions_valid_after", "INTEGER NOT NULL DEFAULT 0"],
  // Versi foto profil yang diunggah (lihat tabel avatars); NULL = inisial.
  ["users", "avatar", "TEXT"],
  // Berkas proyek yang dilampirkan ke satu butir konten (visual untuk review klien). Bila kontennya
  // dihapus, berkasnya tetap ada sebagai berkas proyek biasa (objek di bucket tidak ikut hilang diam-diam).
  ["files", "content_id", "INTEGER REFERENCES content_items(id) ON DELETE SET NULL"],
  // 1 = gambar referensi yang tampil di moodboard proyek (lib/moodboard.ts).
  ["files", "board", "INTEGER NOT NULL DEFAULT 0"],
  // Berkas ini adalah satu versi dari gambar kerja (lib/drawings.ts). Bila gambarnya dihapus,
  // berkasnya tetap ada sebagai berkas proyek biasa.
  ["files", "drawing_id", "INTEGER REFERENCES drawings(id) ON DELETE SET NULL"],
  // 1 = panorama 360 yang tampil di tur proyek (lib/tour.ts); pano_title = nama ruangnya (NULL = dari nama berkas).
  ["files", "pano", "INTEGER NOT NULL DEFAULT 0"],
  ["files", "pano_title", "TEXT"],
  // Brand pemilik proyek (lib/brands.ts). NULL = proyek tanpa brand, perilaku lama.
  ["projects", "brand_id", "INTEGER REFERENCES brands(id)"],
  // Token prompt caching (lib/aiUsage.ts menghitung biayanya terpisah). NULL = baris lama / tidak ada cache.
  ["ai_logs", "cache_read_tokens", "INTEGER"],
  ["ai_logs", "cache_write_tokens", "INTEGER"],
];

function migrate(conn: DB) {
  const cols = new Map<string, Set<string>>();
  for (const [table, column, ddl] of ADDED_COLUMNS) {
    if (!cols.has(table)) {
      const names = (conn.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((r) => r.name);
      cols.set(table, new Set(names));
    }
    const have = cols.get(table)!;
    if (!have.has(column)) {
      conn.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
      have.add(column);
    }
  }
}

/** Nilai pengaturan aplikasi (tabel settings), atau undefined bila belum pernah diisi. */
export function getSetting(conn: DB, key: string): string | undefined {
  return conn.prepare("SELECT value FROM settings WHERE key=?").pluck().get(key) as string | undefined;
}

/** Simpan pengaturan. userId null = diisi sistem (mis. status backup), bukan orang. */
export function setSetting(conn: DB, key: string, value: string, userId: number | null = null) {
  conn
    .prepare(
      `INSERT INTO settings (key, value, updated_by) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=datetime('now')`,
    )
    .run(key, value, userId);
}

const g = globalThis as unknown as { __nartaDb?: DB };

/** Satu koneksi per proses server (aman untuk hot-reload dev). */
export function db(): DB {
  if (!g.__nartaDb) g.__nartaDb = openDb(process.env.DATABASE_PATH ?? "./data/narta-ops.db");
  return g.__nartaDb;
}

/**
 * Buat proyek dengan kode NRT/WPB-YYYY-NNN. Dijalankan dalam transaksi IMMEDIATE
 * supaya dua permintaan bersamaan tidak mendapat nomor yang sama; UNIQUE(code)
 * jadi pengaman terakhir.
 */
export function createProject(
  conn: DB,
  p: {
    agency: Agency;
    clientId: number;
    title: string;
    kind: "proyek" | "retainer";
    scope?: string | null;
    startDate?: string | null;
    dueDate?: string | null;
    year?: number;
  },
): { id: number; code: string } {
  const year = p.year ?? new Date().getFullYear();
  const tx = conn.transaction(() => {
    const codes = conn
      .prepare("SELECT code FROM projects WHERE agency = ? AND code LIKE ?")
      .pluck()
      .all(p.agency, `${p.agency}-${year}-%`) as string[];
    const code = formatProjectCode(p.agency, year, nextSeq(codes, p.agency, year));
    const info = conn
      .prepare(
        `INSERT INTO projects (code, agency, client_id, title, kind, status, scope, start_date, due_date)
         VALUES (?, ?, ?, ?, ?, 'draf', ?, ?, ?)`,
      )
      .run(code, p.agency, p.clientId, p.title, p.kind, p.scope ?? null, p.startDate ?? null, p.dueDate ?? null);
    return { id: Number(info.lastInsertRowid), code };
  });
  return tx.immediate();
}

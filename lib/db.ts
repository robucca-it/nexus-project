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
  // Caption AI untuk platform kedua ({ platform, caption, hashtags }); dikosongkan setelah dijadikan konten (lib/crossPost.ts).
  ["content_items", "cross_caption", "TEXT"],
  // Jam tayang yang direncanakan ("HH:MM", WIB); NULL = belum ditentukan.
  ["content_items", "publish_time", "TEXT"],
  // Contoh caption yang ditiru gayanya oleh Sora. NULL = contoh bawaan (lib/captionPrompt.ts CAPTION_EXAMPLES), '' = tanpa contoh.
  ["content_strategies", "examples", "TEXT"],
  // Angka laporan saat dibuat (JSON ReportData, lib/clientReport.ts). NULL = laporan lama: angkanya dibaca dari data tersimpan.
  ["reports", "data", "TEXT"],
  // Kartu ke PDF laporan klien (lib/pdfDocs.ts); spec-nya kosong ('{}').
  ["assistant_docs", "report_id", "INTEGER REFERENCES reports(id) ON DELETE CASCADE"],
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
  // 1 = hasil generate ini masuk moodboard proyek (files.board) begitu tersimpan.
  ["media_jobs", "board", "INTEGER NOT NULL DEFAULT 0"],
  // Butir konten tujuan visual AI (lib/contentMedia.ts). Hasilnya TIDAK otomatis jadi lampiran.
  ["media_jobs", "content_id", "INTEGER REFERENCES content_items(id) ON DELETE SET NULL"],
  // Arahan pengguna (bahasa sehari-hari) yang menjadi dasar prompt; tampil di percakapan moodboard.
  ["media_jobs", "request", "TEXT"],
  // Waktu hasil yang gagal disimpan diambil ulang (lib/media.ts `retrySave`); batas "sehari" dihitung dari sini.
  ["media_jobs", "retried_at", "TEXT"],
  // Area yang ditandai di gambar acuan (lib/markShape.ts, JSON); hanya area itu yang berubah di hasilnya.
  ["media_jobs", "mark", "TEXT"],
  // Brand yang menjadi acuan promptnya (lib/mediaBrand.ts). NULL = dibuat tanpa brand.
  ["media_jobs", "brand_id", "INTEGER REFERENCES brands(id) ON DELETE SET NULL"],
  // Rekening & kontak yang dipakai invoice ini (lib/invoices.ts). NULL hanya selama divisinya belum punya profil.
  ["invoices", "profile_id", "INTEGER REFERENCES invoice_profiles(id)"],
  // Waktu pesan chat tim ditarik pengirimnya (lib/teamChat.ts `recallMessage`).
  ["team_messages", "recalled_at", "TEXT"],
  // Balasan, sematan, dan nomor perubahan pesan chat tim (lihat lib/schema.sql).
  ["team_messages", "reply_to", "INTEGER REFERENCES team_messages(id) ON DELETE SET NULL"],
  ["team_messages", "pinned_at", "TEXT"],
  ["team_messages", "rev", "INTEGER NOT NULL DEFAULT 0"],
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
  conn.exec("CREATE INDEX IF NOT EXISTS invoices_profile_idx ON invoices(profile_id)");
  moveInvoiceProfiles(conn);
  rebuildAssistantChats(conn);
  for (const table of ["media_jobs", "media_spend_carry"]) widenCheck(conn, table, OLD_KIND, NEW_KIND);
  // Pesan chat tim boleh tanpa teks sejak bisa berisi gambar.
  widenCheck(conn, "team_messages", "CHECK (length(body) BETWEEN 1 AND 4000)", "CHECK (length(body) <= 4000)");
  // Kas kecil boleh untuk divisi di luar NRT/WPB (tabel petty_divisions).
  widenCheck(conn, "petty_cash", "CHECK (agency IN ('NRT','WPB'))", "REFERENCES petty_divisions(code)");
  conn.exec("CREATE INDEX IF NOT EXISTS team_messages_rev ON team_messages(scope, rev) WHERE rev > 0");
  conn.exec("CREATE INDEX IF NOT EXISTS team_messages_pin ON team_messages(scope, pinned_at) WHERE pinned_at IS NOT NULL");
  conn.exec("CREATE INDEX IF NOT EXISTS team_messages_reply ON team_messages(reply_to) WHERE reply_to IS NOT NULL");
  conn.exec("CREATE INDEX IF NOT EXISTS assistant_chats_brand_idx ON assistant_chats(brand_id)");
  conn.exec("CREATE INDEX IF NOT EXISTS assistant_chats_owner_idx ON assistant_chats(created_by) WHERE project_id IS NULL AND brand_id IS NULL");
}

/**
 * Dulu tiap divisi hanya punya satu rekening, disimpan sebagai JSON di settings. Isinya dipindah menjadi profil
 * utama dan semua invoice divisi itu diikat ke sana, supaya rekening di invoice lama tidak berubah saat
 * profil utama diganti. Kunci lama diganti nama (bukan dihapus): pindahnya cukup sekali dan datanya masih ada.
 */
function moveInvoiceProfiles(conn: DB) {
  const fields = ["bank", "account_no", "account_name", "phone", "email", "address", "signer"];
  conn.transaction(() => {
    for (const agency of ["NRT", "WPB"]) {
      const key = `invoice_profile_${agency}`;
      const row = conn.prepare("SELECT value, updated_by FROM settings WHERE key=?").get(key) as { value: string; updated_by: number | null } | undefined;
      if (!row) continue;
      let raw: Record<string, unknown> = {};
      try {
        raw = (JSON.parse(row.value) ?? {}) as Record<string, unknown>;
      } catch { /* isi rusak: dulu juga dibaca sebagai kosong */ }
      const values = fields.map((f) => (typeof raw[f] === "string" ? (raw[f] as string) : ""));
      if (values.some(Boolean)) {
        const id = conn.prepare(`INSERT INTO invoice_profiles (agency, is_main, ${fields.join(", ")}, updated_by) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(agency, ...values, row.updated_by).lastInsertRowid;
        conn.prepare("UPDATE invoices SET profile_id=? WHERE agency=? AND profile_id IS NULL").run(id, agency);
      }
      conn.prepare("UPDATE settings SET key=? WHERE key=?").run(`${key}_lama`, key);
    }
  }).immediate();
}

/**
 * Sejak asisten tunggal, percakapan tidak wajib terikat proyek. SQLite tidak bisa melonggarkan
 * NOT NULL atau menambah CHECK lewat ALTER, jadi tabel lama dibangun ulang dan isinya disalin.
 * foreign_keys dimatikan selama proses: tanpa itu DROP TABLE lama ikut menghapus semua pesan
 * (ON DELETE CASCADE di assistant_messages). Sebelum commit dicek bahwa semua pesan masih menunjuk percakapan yang ada.
 */
function rebuildAssistantChats(conn: DB) {
  const cols = conn.prepare("PRAGMA table_info(assistant_chats)").all() as { name: string; notnull: number }[];
  if (cols.some((c) => c.name === "brand_id")) return;
  const fkWasOn = conn.pragma("foreign_keys", { simple: true }) === 1;
  conn.pragma("foreign_keys = OFF");
  try {
    conn.transaction(() => {
      conn.exec(`
        CREATE TABLE assistant_chats_new (
          id INTEGER PRIMARY KEY,
          project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
          brand_id INTEGER REFERENCES brands(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          CHECK (project_id IS NULL OR brand_id IS NULL)
        );
        INSERT INTO assistant_chats_new (id, project_id, title, created_by, created_at)
          SELECT id, project_id, title, created_by, created_at FROM assistant_chats;
        DROP TABLE assistant_chats;
        ALTER TABLE assistant_chats_new RENAME TO assistant_chats;
        CREATE INDEX IF NOT EXISTS assistant_chats_project_idx ON assistant_chats(project_id);
      `);
      const broken = conn.prepare("PRAGMA foreign_key_check(assistant_messages)").all();
      if (broken.length) throw new Error(`Migrasi assistant_chats: ${broken.length} referensi rusak, dibatalkan.`);
    })();
  } finally {
    if (fkWasOn) conn.pragma("foreign_keys = ON");
  }
}

const OLD_KIND = "CHECK (kind IN ('image','video'))";
const NEW_KIND = "CHECK (kind IN ('image','video','model'))";

/**
 * Longgarkan satu CHECK di tabel lama (mis. kolom kind boleh 'model' sejak Tripo). CHECK tidak bisa diubah
 * lewat ALTER, jadi tabel dibangun ulang dari definisinya sendiri (termasuk kolom yang ditambahkan belakangan)
 * dengan CHECK yang baru, isinya disalin, lalu indeksnya dibuat ulang. foreign_keys dimatikan selama proses
 * (supaya DROP TABLE tidak menghapus baris tabel yang menunjuknya) dan dicek sebelum commit, sama seperti
 * rebuildAssistantChats.
 */
function widenCheck(conn: DB, table: string, oldCheck: string, newCheck: string) {
  const sql = conn.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").pluck().get(table) as string | undefined;
  if (!sql || sql.includes(newCheck)) return;
  if (!sql.includes(oldCheck)) throw new Error(`Migrasi ${table}: definisi CHECK tidak dikenali, dibatalkan.`);
  const temp = `${table}_new`;
  const created = sql.replace(oldCheck, newCheck).replace(new RegExp(`^CREATE TABLE\\s+"?${table}"?`), `CREATE TABLE ${temp}`);
  if (!created.startsWith(`CREATE TABLE ${temp}`)) throw new Error(`Migrasi ${table}: nama tabel tidak dikenali, dibatalkan.`);
  const indexes = conn.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name=? AND sql IS NOT NULL").pluck().all(table) as string[];
  const fkWasOn = conn.pragma("foreign_keys", { simple: true }) === 1;
  conn.pragma("foreign_keys = OFF");
  try {
    conn.transaction(() => {
      const before = conn.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number;
      conn.exec(created);
      conn.exec(`INSERT INTO ${temp} SELECT * FROM ${table}`);
      conn.exec(`DROP TABLE ${table}`);
      conn.exec(`ALTER TABLE ${temp} RENAME TO ${table}`);
      for (const ix of indexes) conn.exec(ix);
      const after = conn.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number;
      if (after !== before) throw new Error(`Migrasi ${table}: ${before} baris jadi ${after}, dibatalkan.`);
      const broken = conn.prepare(`PRAGMA foreign_key_check(${table})`).all();
      if (broken.length) throw new Error(`Migrasi ${table}: ${broken.length} referensi rusak, dibatalkan.`);
    })();
  } finally {
    if (fkWasOn) conn.pragma("foreign_keys = ON");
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
        `INSERT INTO projects (code, agency, client_id, title, kind, status, scope)
         VALUES (?, ?, ?, ?, ?, 'berjalan', ?)`,
      )
      .run(code, p.agency, p.clientId, p.title, p.kind, p.scope ?? null);
    return { id: Number(info.lastInsertRowid), code };
  });
  return tx.immediate();
}

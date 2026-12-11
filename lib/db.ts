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
  return db;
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

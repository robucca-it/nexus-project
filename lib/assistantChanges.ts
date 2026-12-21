// Usulan perubahan data dari Sora. Alurnya:
//   1. AI memanggil alat `usulkan_perubahan`: server memeriksa akses dan isian, mencatat nilai saat ini
//      (`before`), lalu menyimpan usulan berstatus "menunggu". Belum ada data yang berubah.
//   2. Admin divisi itu (atau super admin) menekan Setujui di kartu chat atau di halaman Persetujuan.
//      Server memeriksa ulang akses dan membandingkan data sekarang dengan `before`: bila sudah diubah
//      orang lain, usulan gagal dan tidak menimpa apa pun. Baru setelah itu perubahan ditulis.
// To-do pribadi (owner_only) disetujui pemiliknya sendiri, karena admin memang tidak bisa melihatnya.
// Tidak ada jenis hapus dan tidak ada yang mengirim apa pun ke klien. Modul ini tanpa AI dan tanpa Next.js.
import type { DB } from "./db.ts";
import { AGENCIES, PROJECT_STATUSES, TASK_STATUSES, isKey, type Agency } from "./config.ts";
import { isIsoDate } from "./util.ts";

export type ChangeUser = { id: number; agency: Agency | "ALL"; role?: "admin" | "staff" };
export type ChangeChat = { kind: "proyek" | "brand" | "umum"; chatId: number; messageId: number; projectId: number | null };
export type ChangeStatus = "menunggu" | "disetujui" | "ditolak" | "gagal" | "batal";
type Vals = Record<string, string | number | null>;

/** Bentuk usulan yang sudah lolos pemeriksaan, siap disimpan. */
type Prepared = { agency: Agency | null; ownerOnly: boolean; targetId: number | null; projectId: number | null; payload: Vals; before: Vals | null; summary: string; detail: string[] };
type Prep = { ok: true; p: Prepared } | { ok: false; error: string };
type Applied = { ok: true; message: string; href: string } | { ok: false; error: string };

type Spec = {
  label: string;
  note: string;
  prepare: (conn: DB, u: ChangeUser, chat: ChangeChat, raw: Record<string, unknown>) => Prep;
  /** Dijalankan di dalam transaksi setelah akses dan konflik diperiksa. */
  apply: (conn: DB, c: ChangeRow) => Applied;
};

export const MAX_CHANGES_PER_TURN = 5;
const NONE = "kosong";
const s = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const has = (raw: Record<string, unknown>, k: string) => raw[k] !== undefined && raw[k] !== null && raw[k] !== "";
const scopeOf = (u: ChangeUser) => (u.agency === "ALL" ? null : u.agency);
const canSee = (u: ChangeUser, agency: string) => u.agency === "ALL" || u.agency === agency;
const show = (v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? "-" : String(v));

type Proj = { id: number; code: string; title: string; agency: Agency; status: string; scope: string | null; start_date: string | null; due_date: string | null; dp_received: number };
function projectFor(conn: DB, u: ChangeUser, chat: ChangeChat, code: string): Proj | null {
  const ag = scopeOf(u);
  const cols = "id, code, title, agency, status, scope, start_date, due_date, dp_received";
  const r = code
    ? conn.prepare(`SELECT ${cols} FROM projects WHERE code=? COLLATE NOCASE AND (? IS NULL OR agency=?)`).get(code, ag, ag)
    : chat.projectId
      ? conn.prepare(`SELECT ${cols} FROM projects WHERE id=? AND (? IS NULL OR agency=?)`).get(chat.projectId, ag, ag)
      : undefined;
  return (r as Proj | undefined) ?? null;
}

/** Tanggal dari isian: undefined = tidak diubah, null = dikosongkan, string = tanggal baru. */
function dateField(raw: Record<string, unknown>, key: string, label: string): { ok: true; v: string | null | undefined } | { ok: false; error: string } {
  if (!has(raw, key)) return { ok: true, v: undefined };
  const v = s(raw[key], 20);
  if (v.toLowerCase() === NONE) return { ok: true, v: null };
  return isIsoDate(v) ? { ok: true, v } : { ok: false, error: `${label} harus YYYY-MM-DD (atau "${NONE}" untuk mengosongkan).` };
}

/** PIC dari nama: anggota divisi proyek (atau super admin). undefined = tidak diubah, null = dikosongkan. */
function picField(conn: DB, raw: Record<string, unknown>, agency: Agency): { ok: true; v: number | null | undefined; name: string } | { ok: false; error: string } {
  if (!has(raw, "pic")) return { ok: true, v: undefined, name: "" };
  const name = s(raw.pic, 80);
  if (name.toLowerCase() === NONE) return { ok: true, v: null, name: "-" };
  const team = conn.prepare("SELECT id, name FROM users WHERE agency IN (?, 'ALL') ORDER BY name").all(agency) as { id: number; name: string }[];
  const lc = name.toLowerCase();
  const exact = team.filter((t) => t.name.toLowerCase() === lc);
  const pick = exact.length ? exact : team.filter((t) => t.name.toLowerCase().startsWith(lc));
  if (pick.length !== 1) return { ok: false, error: `PIC "${name}" ${pick.length ? "ambigu" : "tidak ditemukan"}. Pilihan: ${team.map((t) => t.name).join(", ") || "-"}.` };
  return { ok: true, v: pick[0].id, name: pick[0].name };
}

const userName = (conn: DB, id: number | null) => (id === null ? "-" : ((conn.prepare("SELECT name FROM users WHERE id=?").pluck().get(id) as string | undefined) ?? `#${id}`));
const taskLabel = (st: string | null) => (st && isKey(TASK_STATUSES, st) ? TASK_STATUSES[st] : show(st));
const projLabel = (st: string | null) => (st && isKey(PROJECT_STATUSES, st) ? PROJECT_STATUSES[st] : show(st));

export const CHANGES: Record<string, Spec> = {
  tambah_tugas: {
    label: "Tambah tugas",
    note: "Isi `judul`; opsional `deadline`, `pic` (nama), `status`.",
    prepare(conn, u, chat, raw) {
      const p = projectFor(conn, u, chat, s(raw.kode_proyek, 40));
      if (!p) return { ok: false, error: "Proyek tidak ditemukan atau tidak bisa diakses pengguna ini. Isi kode_proyek." };
      const title = s(raw.judul, 300);
      if (!title) return { ok: false, error: "Isi judul tugasnya." };
      const due = dateField(raw, "deadline", "Deadline");
      if (!due.ok) return due;
      const pic = picField(conn, raw, p.agency);
      if (!pic.ok) return pic;
      const st = s(raw.status, 20) || "todo";
      if (!isKey(TASK_STATUSES, st)) return { ok: false, error: `Status tugas: ${Object.keys(TASK_STATUSES).join(", ")}.` };
      const payload = { project_id: p.id, title, due_date: due.v ?? null, assignee_id: pic.v ?? null, status: st };
      return {
        ok: true,
        p: {
          agency: p.agency, ownerOnly: false, targetId: null, projectId: p.id, payload, before: null,
          summary: `Tambah tugas di ${p.code}: ${title}`,
          detail: [`Judul: ${title}`, `Deadline: ${show(payload.due_date)}`, `PIC: ${pic.v ? pic.name : "-"}`, `Status: ${TASK_STATUSES[st]}`],
        },
      };
    },
    apply(conn, c) {
      const v = c.payload;
      if (v.assignee_id !== null && !conn.prepare("SELECT 1 FROM users u JOIN projects p ON p.id=? WHERE u.id=? AND (u.agency='ALL' OR u.agency=p.agency)").get(v.project_id, v.assignee_id))
        return { ok: false, error: "PIC-nya sudah bukan anggota divisi proyek ini." };
      conn.prepare("INSERT INTO tasks (project_id, title, assignee_id, due_date, status) VALUES (?, ?, ?, ?, ?)").run(v.project_id, v.title, v.assignee_id, v.due_date, v.status);
      return { ok: true, message: "Tugas ditambahkan.", href: `/projects/${v.project_id}` };
    },
  },

  ubah_tugas: {
    label: "Ubah tugas",
    note: "Isi `tugas_id` (dari daftar_tugas) dan yang berubah saja: `judul`, `status`, `deadline`, `pic`.",
    prepare(conn, u, _chat, raw) {
      const id = typeof raw.tugas_id === "number" && Number.isSafeInteger(raw.tugas_id) ? raw.tugas_id : 0;
      const t = conn
        .prepare("SELECT t.id, t.title, t.status, t.due_date, t.assignee_id, p.id AS pid, p.code, p.agency FROM tasks t JOIN projects p ON p.id=t.project_id WHERE t.id=?")
        .get(id) as { id: number; title: string; status: string; due_date: string | null; assignee_id: number | null; pid: number; code: string; agency: Agency } | undefined;
      if (!t || !canSee(u, t.agency)) return { ok: false, error: "Tugas tidak ditemukan. Pakai daftar_tugas untuk melihat id-nya." };
      const payload: Vals = {};
      const detail: string[] = [];
      const title = s(raw.judul, 300);
      if (title && title !== t.title) { payload.title = title; detail.push(`Judul: ${t.title} → ${title}`); }
      const st = s(raw.status, 20);
      if (st) {
        if (!isKey(TASK_STATUSES, st)) return { ok: false, error: `Status tugas: ${Object.keys(TASK_STATUSES).join(", ")}.` };
        if (st !== t.status) { payload.status = st; detail.push(`Status: ${taskLabel(t.status)} → ${TASK_STATUSES[st]}`); }
      }
      const due = dateField(raw, "deadline", "Deadline");
      if (!due.ok) return due;
      if (due.v !== undefined && due.v !== t.due_date) { payload.due_date = due.v; detail.push(`Deadline: ${show(t.due_date)} → ${show(due.v)}`); }
      const pic = picField(conn, raw, t.agency);
      if (!pic.ok) return pic;
      if (pic.v !== undefined && pic.v !== t.assignee_id) { payload.assignee_id = pic.v; detail.push(`PIC: ${userName(conn, t.assignee_id)} → ${pic.v === null ? "-" : pic.name}`); }
      if (!detail.length) return { ok: false, error: "Tidak ada yang berubah dari data sekarang." };
      const before: Vals = {};
      for (const k of Object.keys(payload)) before[k] = t[k as keyof typeof t] as string | number | null;
      return { ok: true, p: { agency: t.agency, ownerOnly: false, targetId: t.id, projectId: t.pid, payload, before, summary: `Ubah tugas ${t.code}: ${t.title}`, detail } };
    },
    apply(conn, c) {
      const v = c.payload;
      if (v.assignee_id !== undefined && v.assignee_id !== null && !conn.prepare("SELECT 1 FROM users u JOIN tasks t ON t.id=? JOIN projects p ON p.id=t.project_id WHERE u.id=? AND (u.agency='ALL' OR u.agency=p.agency)").get(c.target_id, v.assignee_id))
        return { ok: false, error: "PIC-nya sudah bukan anggota divisi proyek ini." };
      setColumns(conn, "tasks", c.target_id!, v, ["title", "status", "due_date", "assignee_id"]);
      return { ok: true, message: "Tugas diubah.", href: `/projects/${c.project_id}` };
    },
  },

  ubah_proyek: {
    label: "Ubah proyek",
    note: "Isi yang berubah saja: `judul`, `status`, `mulai`, `deadline`, `scope`.",
    prepare(conn, u, chat, raw) {
      const p = projectFor(conn, u, chat, s(raw.kode_proyek, 40));
      if (!p) return { ok: false, error: "Proyek tidak ditemukan atau tidak bisa diakses pengguna ini. Isi kode_proyek." };
      const payload: Vals = {};
      const detail: string[] = [];
      const title = s(raw.judul, 200);
      if (title && title !== p.title) { payload.title = title; detail.push(`Judul: ${p.title} → ${title}`); }
      const st = s(raw.status, 20);
      if (st) {
        if (!isKey(PROJECT_STATUSES, st)) return { ok: false, error: `Status proyek: ${Object.keys(PROJECT_STATUSES).join(", ")}.` };
        if (st !== p.status) {
          payload.status = st;
          detail.push(`Status: ${projLabel(p.status)} → ${PROJECT_STATUSES[st]}`);
          if (st === "berjalan" && !p.dp_received) detail.push("Perhatian: DP belum masuk. Menyetujui = lanjut tanpa DP.");
        }
      }
      for (const [key, col, label] of [["mulai", "start_date", "Mulai"], ["deadline", "due_date", "Deadline"]] as const) {
        const d = dateField(raw, key, label);
        if (!d.ok) return d;
        if (d.v !== undefined && d.v !== p[col]) { payload[col] = d.v; detail.push(`${label}: ${show(p[col])} → ${show(d.v)}`); }
      }
      if (has(raw, "scope")) {
        const scope = typeof raw.scope === "string" ? raw.scope.replace(/\r\n?/g, "\n").trim().slice(0, 8000) : "";
        if (scope && scope !== (p.scope ?? "")) { payload.scope = scope; detail.push(`Scope: ${show(p.scope && p.scope.length > 120 ? `${p.scope.slice(0, 120)}…` : p.scope)} → ${scope.length > 300 ? `${scope.slice(0, 300)}…` : scope}`); }
      }
      if (!detail.length) return { ok: false, error: "Tidak ada yang berubah dari data sekarang." };
      const before: Vals = {};
      for (const k of Object.keys(payload)) before[k] = p[k as keyof Proj] as string | number | null;
      return { ok: true, p: { agency: p.agency, ownerOnly: false, targetId: p.id, projectId: p.id, payload, before, summary: `Ubah proyek ${p.code}: ${p.title}`, detail } };
    },
    apply(conn, c) {
      setColumns(conn, "projects", c.target_id!, c.payload, ["title", "status", "start_date", "due_date", "scope"]);
      return { ok: true, message: "Proyek diubah.", href: `/projects/${c.target_id}` };
    },
  },

  tambah_todo: {
    label: "Tambah to-do pribadi",
    note: "Hanya di chat umum. Isi `judul`, opsional `deadline`. Disetujui pemiliknya sendiri.",
    prepare(_conn, _u, chat, raw) {
      if (chat.kind !== "umum") return { ok: false, error: "To-do pribadi hanya dari chat umum." };
      const title = s(raw.judul, 200);
      if (!title) return { ok: false, error: "Isi judul to-do-nya." };
      const due = dateField(raw, "deadline", "Deadline");
      if (!due.ok) return due;
      return { ok: true, p: { agency: null, ownerOnly: true, targetId: null, projectId: null, payload: { title, due_date: due.v ?? null }, before: null, summary: `To-do: ${title}`, detail: [`Deadline: ${show(due.v)}`] } };
    },
    apply(conn, c) {
      conn.prepare("INSERT INTO todos (user_id, title, due_date) VALUES (?, ?, ?)").run(c.created_by, c.payload.title, c.payload.due_date);
      return { ok: true, message: "To-do ditambahkan.", href: "/tasks" };
    },
  },
};
export const CHANGE_KINDS = Object.keys(CHANGES);

/** UPDATE kolom yang ada di payload saja; nama kolom dari daftar tetap, bukan dari isian. */
function setColumns(conn: DB, table: "tasks" | "projects", id: number, v: Vals, allowed: string[]) {
  const cols = allowed.filter((k) => k in v);
  if (!cols.length) return;
  conn.prepare(`UPDATE ${table} SET ${cols.map((k) => `${k}=?`).join(", ")} WHERE id=?`).run(...cols.map((k) => v[k]), id);
}

/** Nilai sekarang dari kolom yang diusulkan diubah, untuk dibandingkan dengan `before`. */
function currentValues(conn: DB, c: ChangeRow): Vals | null {
  if (!c.before) return null;
  const table = c.kind === "ubah_tugas" ? "tasks" : c.kind === "ubah_proyek" ? "projects" : null;
  if (!table || c.target_id === null) return null;
  const cols = Object.keys(c.before).filter((k) => /^[a-z_]+$/.test(k));
  if (!cols.length) return null;
  return (conn.prepare(`SELECT ${cols.join(", ")} FROM ${table} WHERE id=?`).get(c.target_id) as Vals | undefined) ?? null;
}

// ---------------------------------------------------------------- simpan dan baca

export type ChangeRow = {
  id: number; chat_id: number | null; message_id: number | null; agency: Agency | null; owner_only: number; kind: string;
  target_id: number | null; project_id: number | null; payload: Vals; before: Vals | null; summary: string; detail: string; reason: string | null;
  status: ChangeStatus; result: string | null; href: string | null; created_by: number | null; creator: string | null;
  decided_by: number | null; decider: string | null; created_at: string; decided_at: string | null;
};

export function createChange(
  conn: DB, u: ChangeUser, chat: ChangeChat, kind: unknown, raw: Record<string, unknown>,
): { ok: true; id: number; summary: string; approver: string } | { ok: false; error: string } {
  if (typeof kind !== "string" || !(kind in CHANGES)) return { ok: false, error: `Jenis perubahan tidak dikenal. Pilihan: ${CHANGE_KINDS.join(", ")}.` };
  const n = conn.prepare("SELECT COUNT(*) FROM assistant_changes WHERE message_id=?").pluck().get(chat.messageId) as number;
  if (n >= MAX_CHANGES_PER_TURN) return { ok: false, error: `Maksimal ${MAX_CHANGES_PER_TURN} usulan per pertanyaan.` };
  const r = CHANGES[kind].prepare(conn, u, chat, raw);
  if (!r.ok) return r;
  const p = r.p;
  const reason = s(raw.alasan, 300) || null;
  const id = Number(
    conn
      .prepare(
        `INSERT INTO assistant_changes (chat_id, message_id, agency, owner_only, kind, target_id, project_id, payload, before, summary, detail, reason, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(chat.chatId, chat.messageId, p.agency, p.ownerOnly ? 1 : 0, kind, p.targetId, p.projectId, JSON.stringify(p.payload), p.before ? JSON.stringify(p.before) : null, p.summary, p.detail.join("\n"), reason, u.id)
      .lastInsertRowid,
  );
  return { ok: true, id, summary: p.summary, approver: p.ownerOnly ? "pengguna sendiri" : `admin ${AGENCIES[p.agency!]} atau super admin` };
}

type Raw = Omit<ChangeRow, "payload" | "before"> & { payload: string; before: string | null };
const parse = (r: Raw): ChangeRow => {
  const j = (t: string | null): Vals | null => {
    if (!t) return null;
    try {
      return JSON.parse(t) as Vals;
    } catch {
      return null;
    }
  };
  return { ...r, payload: j(r.payload) ?? {}, before: j(r.before) };
};
const SELECT = `SELECT c.id, c.chat_id, c.message_id, c.agency, c.owner_only, c.kind, c.target_id, c.project_id, c.payload, c.before, c.summary, c.detail, c.reason,
  c.status, c.result, c.href, c.created_by, cu.name AS creator, c.decided_by, du.name AS decider, c.created_at, c.decided_at
  FROM assistant_changes c LEFT JOIN users cu ON cu.id=c.created_by LEFT JOIN users du ON du.id=c.decided_by`;

export function getChange(conn: DB, id: number): ChangeRow | null {
  const r = conn.prepare(`${SELECT} WHERE c.id=?`).get(id) as Raw | undefined;
  return r ? parse(r) : null;
}

/** Usulan satu percakapan (pemanggil sudah memastikan percakapan boleh dilihat). */
export function chatChanges(conn: DB, chatId: number): ChangeRow[] {
  return (conn.prepare(`${SELECT} WHERE c.chat_id=? ORDER BY c.id`).all(chatId) as Raw[]).map(parse);
}

/** Boleh memutuskan (setujui/tolak)? Admin divisi usulan itu atau super admin; to-do: pemiliknya. */
export function mayDecide(u: ChangeUser, c: Pick<ChangeRow, "owner_only" | "agency" | "created_by">): boolean {
  if (c.owner_only) return c.created_by === u.id;
  return u.role === "admin" && c.agency !== null && canSee(u, c.agency);
}

/** Boleh melihat usulan ini di halaman Persetujuan? Pengusul, atau yang boleh memutuskan. */
export function maySee(u: ChangeUser, c: Pick<ChangeRow, "owner_only" | "agency" | "created_by">): boolean {
  return c.created_by === u.id || mayDecide(u, c);
}

/** Antrean untuk yang boleh memutuskan (tanpa to-do orang lain). */
export function pendingFor(conn: DB, u: ChangeUser, limit = 100): ChangeRow[] {
  if (u.role !== "admin") return (conn.prepare(`${SELECT} WHERE c.status='menunggu' AND c.owner_only=1 AND c.created_by=? ORDER BY c.id LIMIT ?`).all(u.id, limit) as Raw[]).map(parse);
  const ag = scopeOf(u);
  return (conn
    .prepare(`${SELECT} WHERE c.status='menunggu' AND ((c.owner_only=0 AND (? IS NULL OR c.agency=?)) OR (c.owner_only=1 AND c.created_by=?)) ORDER BY c.id LIMIT ?`)
    .all(ag, ag, u.id, limit) as Raw[]).map(parse);
}

export function pendingCount(conn: DB, u: ChangeUser): number {
  if (u.role !== "admin") return conn.prepare("SELECT COUNT(*) FROM assistant_changes WHERE status='menunggu' AND owner_only=1 AND created_by=?").pluck().get(u.id) as number;
  const ag = scopeOf(u);
  return conn
    .prepare("SELECT COUNT(*) FROM assistant_changes WHERE status='menunggu' AND ((owner_only=0 AND (? IS NULL OR agency=?)) OR (owner_only=1 AND created_by=?))")
    .pluck().get(ag, ag, u.id) as number;
}

/** Riwayat: usulan sendiri, plus yang sudah diputuskan di divisi yang bisa diputuskan admin ini. */
export function recentFor(conn: DB, u: ChangeUser, limit = 30): ChangeRow[] {
  const admin = u.role === "admin" ? 1 : 0;
  const ag = scopeOf(u);
  return (conn
    .prepare(
      `${SELECT} WHERE c.status!='menunggu' AND (c.created_by=? OR (? = 1 AND c.owner_only=0 AND (? IS NULL OR c.agency=?)))
       ORDER BY COALESCE(c.decided_at, c.created_at) DESC, c.id DESC LIMIT ?`,
    )
    .all(u.id, admin, ag, ag, limit) as Raw[]).map(parse);
}

/** Usulan sendiri yang masih menunggu (untuk staf di halaman Persetujuan). */
export function myPending(conn: DB, u: ChangeUser, limit = 50): ChangeRow[] {
  return (conn.prepare(`${SELECT} WHERE c.status='menunggu' AND c.created_by=? ORDER BY c.id LIMIT ?`).all(u.id, limit) as Raw[]).map(parse);
}

// ---------------------------------------------------------------- keputusan

const NOT_FOUND = "Usulan nggak ketemu.";

/**
 * Setujui: periksa hak, ambil usulan secara atomik (klik ganda / dua admin), periksa ulang akses ke
 * data dan konflik, lalu terapkan. Semua di satu transaksi; bila gagal, usulan berstatus "gagal"
 * dengan alasannya dan data tidak berubah.
 */
export function approveChange(conn: DB, u: ChangeUser, id: number): Applied {
  const c = getChange(conn, id);
  if (!c || !maySee(u, c)) return { ok: false, error: NOT_FOUND };
  if (!mayDecide(u, c)) return { ok: false, error: "Yang bisa setujui cuma admin divisi ini." };
  if (c.status !== "menunggu") return { ok: false, error: "Usulan ini udah diputuskan." };
  const spec = CHANGES[c.kind];
  const outcome = conn.transaction((): Applied => {
    if (conn.prepare("UPDATE assistant_changes SET status='disetujui' WHERE id=? AND status='menunggu'").run(id).changes !== 1) return { ok: false, error: "Usulan ini udah diputuskan." };
    if (!spec) return fail(conn, u, id, "Jenis usulan ini udah nggak didukung.");
    // Proyek/tugas yang dituju masih ada dan masih di divisi yang sama?
    if (c.project_id !== null || c.kind !== "tambah_todo") {
      const pa = c.project_id === null ? null : (conn.prepare("SELECT agency FROM projects WHERE id=?").pluck().get(c.project_id) as string | undefined);
      if (!pa || pa !== c.agency) return fail(conn, u, id, "Proyeknya udah nggak ada.");
    }
    if (c.before) {
      const now = currentValues(conn, c);
      if (!now) return fail(conn, u, id, "Datanya udah nggak ada.");
      const changed = Object.keys(c.before).filter((k) => (now[k] ?? null) !== (c.before![k] ?? null));
      if (changed.length) return fail(conn, u, id, "Datanya udah diubah orang lain sejak diusulkan. Minta Sora usulkan ulang.");
    }
    const r = spec.apply(conn, c);
    if (!r.ok) return fail(conn, u, id, r.error);
    conn.prepare("UPDATE assistant_changes SET result=?, href=?, decided_by=?, decided_at=datetime('now') WHERE id=?").run(r.message, r.href, u.id, id);
    return r;
  })();
  return outcome;
}

function fail(conn: DB, u: ChangeUser, id: number, error: string): Applied {
  conn.prepare("UPDATE assistant_changes SET status='gagal', result=?, decided_by=?, decided_at=datetime('now') WHERE id=?").run(error, u.id, id);
  return { ok: false, error };
}

export function rejectChange(conn: DB, u: ChangeUser, id: number, note: string | null = null): Applied {
  const c = getChange(conn, id);
  if (!c || !maySee(u, c)) return { ok: false, error: NOT_FOUND };
  if (!mayDecide(u, c)) return { ok: false, error: "Yang bisa tolak cuma admin divisi ini." };
  const ok = conn
    .prepare("UPDATE assistant_changes SET status='ditolak', result=?, decided_by=?, decided_at=datetime('now') WHERE id=? AND status='menunggu'")
    .run(s(note, 300) || null, u.id, id).changes === 1;
  return ok ? { ok: true, message: "Usulan ditolak.", href: "" } : { ok: false, error: "Usulan ini udah diputuskan." };
}

/** Pengusul membatalkan usulannya sendiri selama masih menunggu. */
export function cancelChange(conn: DB, u: ChangeUser, id: number): Applied {
  const ok = conn
    .prepare("UPDATE assistant_changes SET status='batal', decided_by=?, decided_at=datetime('now') WHERE id=? AND status='menunggu' AND created_by=?")
    .run(u.id, id, u.id).changes === 1;
  return ok ? { ok: true, message: "Usulan dibatalin.", href: "" } : { ok: false, error: NOT_FOUND };
}

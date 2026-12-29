// Usulan perubahan data dari Sora. Alurnya:
//   1. AI memanggil alat `usulkan_perubahan`: server memeriksa akses dan isian, mencatat nilai saat ini
//      (`before`), lalu menyimpan usulan berstatus "menunggu". Belum ada data yang berubah.
//   2. Admin divisi itu (atau super admin) menekan Setujui di kartu chat atau di halaman Persetujuan.
//      Server memeriksa ulang akses dan membandingkan data sekarang dengan `before`: bila sudah diubah
//      orang lain, usulan gagal dan tidak menimpa apa pun. Baru setelah itu perubahan ditulis.
// To-do pribadi (owner_only) disetujui pemiliknya sendiri, karena admin memang tidak bisa melihatnya.
// Pengecualian: buat_invoice yang diminta admin divisinya langsung diterapkan (lib/assistantTools.ts invoiceNow),
// tetap lewat approveChange supaya pemeriksaan dan jejaknya sama.
// Tidak ada jenis hapus dan tidak ada yang mengirim apa pun ke klien. Modul ini tanpa AI dan tanpa Next.js.
import type { DB } from "./db.ts";
import { m } from "./i18n.ts";
import { hideCodes } from "./projectNames.ts";
import { AGENCIES, CONTENT_STATUSES, LEAD_STATUSES, PROJECT_STATUSES, PURCHASE_STATUSES, TASK_STATUSES, isKey, type Agency } from "./config.ts";
import { isClock, isIsoDate, todayWIB } from "./util.ts";
import { fmtQty, fmtRp, lineTotal, parsePrice, parseQty, savePurchase } from "./budget.ts";
import { MAX_INVOICE_ITEMS, createInvoice, invoiceCode, type InvoiceInput, type ItemInput } from "./invoices.ts";
import { PETTY_KINDS, categoryByName, categoryNamer, createPetty, listCategories } from "./pettyCash.ts";

export type ChangeUser = { id: number; agency: Agency | "ALL"; role?: "admin" | "staff" };
export type ChangeChat = { kind: "proyek" | "brand" | "umum"; chatId: number; messageId: number; projectId: number | null };
export type ChangeStatus = "menunggu" | "disetujui" | "ditolak" | "gagal" | "batal";
type Vals = Record<string, string | number | null>;

/** Bentuk usulan yang sudah lolos pemeriksaan, siap disimpan. */
type Prepared = { agency: Agency | null; ownerOnly: boolean; targetId: number | null; projectId: number | null; payload: Vals; before: Vals | null; summary: string; detail: string[] };
type Prep = { ok: true; p: Prepared } | { ok: false; error: string };
type Applied = { ok: true; message: string; href: string } | { ok: false; error: string };

type Table = "tasks" | "projects" | "leads" | "content_items" | "purchases";
type Spec = {
  label: string;
  note: string;
  /** Untuk jenis "ubah": tabel target, dipakai membaca nilai sekarang (cek konflik). */
  table?: Table;
  /** Usulan ini wajib terikat proyek yang masih ada di divisi yang sama saat disetujui. */
  projectRequired?: boolean;
  prepare: (conn: DB, u: ChangeUser, chat: ChangeChat, raw: Record<string, unknown>) => Prep;
  /** Dijalankan di dalam transaksi setelah akses dan konflik diperiksa. */
  apply: (conn: DB, c: ChangeRow, approverId: number) => Applied;
};

/** Label baris rincian di kartu usulan. */
const L = {
  title: m("Judul", "Title"),
  due: m("Tenggat", "Due date"),
  pic: m("PIC", "Assignee"),
  scope: m("Lingkup pekerjaan", "Scope of work"),
  client: m("Klien", "Client"),
  division: m("Divisi", "Division"),
  date: m("Tanggal", "Date"),
  time: m("Jam", "Time"),
  idea: m("Ide", "Idea"),
  item: m("Barang", "Item"),
  qty: m("Jumlah", "Quantity"),
  price: m("Harga satuan", "Unit price"),
  need: m("Dibutuhkan pada", "Needed by"),
  billed: m("Ditagih ke", "Billed to"),
  subject: m("Perihal", "Subject"),
  discount: m("Diskon", "Discount"),
  tax: m("Pajak", "Tax"),
  paid: m("Sudah dibayar", "Already paid"),
  note: m("Catatan", "Notes"),
  purpose: m("Keperluan", "Description"),
  category: m("Kategori", "Category"),
  project: m("Proyek", "Project"),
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
    label: m("Tambah tugas", "Add task"),
    projectRequired: true,
    note: "Isi `judul`; opsional `deadline`, `pic` (nama), `status`.",
    prepare(conn, u, chat, raw) {
      const p = projectFor(conn, u, chat, s(raw.kode_proyek, 40));
      if (!p) return { ok: false, error: "Proyek tidak ditemukan atau tidak bisa diakses pengguna ini. Isi kode_proyek." };
      const title = s(raw.judul, 300);
      if (!title) return { ok: false, error: "Isi judul tugasnya." };
      const due = dateField(raw, "deadline", L.due);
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
          summary: m(`Tambah tugas di ${p.title}: ${title}`, `Add task to ${p.title}: ${title}`),
          detail: [`${L.title}: ${title}`, `${L.due}: ${show(payload.due_date)}`, `${L.pic}: ${pic.v ? pic.name : "-"}`, `Status: ${TASK_STATUSES[st]}`],
        },
      };
    },
    apply(conn, c) {
      const v = c.payload;
      if (v.assignee_id !== null && !conn.prepare("SELECT 1 FROM users u JOIN projects p ON p.id=? WHERE u.id=? AND (u.agency='ALL' OR u.agency=p.agency)").get(v.project_id, v.assignee_id))
        return { ok: false, error: m("PIC tersebut bukan lagi anggota divisi proyek ini.", "The assignee is no longer a member of this project's division.") };
      conn.prepare("INSERT INTO tasks (project_id, title, assignee_id, due_date, status) VALUES (?, ?, ?, ?, ?)").run(v.project_id, v.title, v.assignee_id, v.due_date, v.status);
      return { ok: true, message: m("Tugas ditambahkan.", "Task added."), href: `/projects/${v.project_id}` };
    },
  },

  ubah_tugas: {
    label: m("Ubah tugas", "Edit task"),
    table: "tasks",
    projectRequired: true,
    note: "Isi `tugas_id` (dari daftar_tugas) dan yang berubah saja: `judul`, `status`, `deadline`, `pic`.",
    prepare(conn, u, _chat, raw) {
      const id = typeof raw.tugas_id === "number" && Number.isSafeInteger(raw.tugas_id) ? raw.tugas_id : 0;
      const t = conn
        .prepare("SELECT t.id, t.title, t.status, t.due_date, t.assignee_id, p.id AS pid, p.title AS project, p.agency FROM tasks t JOIN projects p ON p.id=t.project_id WHERE t.id=?")
        .get(id) as { id: number; title: string; status: string; due_date: string | null; assignee_id: number | null; pid: number; project: string; agency: Agency } | undefined;
      if (!t || !canSee(u, t.agency)) return { ok: false, error: "Tugas tidak ditemukan. Pakai daftar_tugas untuk melihat id-nya." };
      const payload: Vals = {};
      const detail: string[] = [];
      const title = s(raw.judul, 300);
      if (title && title !== t.title) { payload.title = title; detail.push(`${L.title}: ${t.title} → ${title}`); }
      const st = s(raw.status, 20);
      if (st) {
        if (!isKey(TASK_STATUSES, st)) return { ok: false, error: `Status tugas: ${Object.keys(TASK_STATUSES).join(", ")}.` };
        if (st !== t.status) { payload.status = st; detail.push(`Status: ${taskLabel(t.status)} → ${TASK_STATUSES[st]}`); }
      }
      const due = dateField(raw, "deadline", L.due);
      if (!due.ok) return due;
      if (due.v !== undefined && due.v !== t.due_date) { payload.due_date = due.v; detail.push(`${L.due}: ${show(t.due_date)} → ${show(due.v)}`); }
      const pic = picField(conn, raw, t.agency);
      if (!pic.ok) return pic;
      if (pic.v !== undefined && pic.v !== t.assignee_id) { payload.assignee_id = pic.v; detail.push(`${L.pic}: ${userName(conn, t.assignee_id)} → ${pic.v === null ? "-" : pic.name}`); }
      if (!detail.length) return { ok: false, error: "Tidak ada yang berubah dari data sekarang." };
      const before: Vals = {};
      for (const k of Object.keys(payload)) before[k] = t[k as keyof typeof t] as string | number | null;
      return { ok: true, p: { agency: t.agency, ownerOnly: false, targetId: t.id, projectId: t.pid, payload, before, summary: m(`Ubah tugas ${t.project}: ${t.title}`, `Edit task in ${t.project}: ${t.title}`), detail } };
    },
    apply(conn, c) {
      const v = c.payload;
      if (v.assignee_id !== undefined && v.assignee_id !== null && !conn.prepare("SELECT 1 FROM users u JOIN tasks t ON t.id=? JOIN projects p ON p.id=t.project_id WHERE u.id=? AND (u.agency='ALL' OR u.agency=p.agency)").get(c.target_id, v.assignee_id))
        return { ok: false, error: m("PIC tersebut bukan lagi anggota divisi proyek ini.", "The assignee is no longer a member of this project's division.") };
      setColumns(conn, "tasks", c.target_id!, v, ["title", "status", "due_date", "assignee_id"]);
      return { ok: true, message: m("Tugas diperbarui.", "Task updated."), href: `/projects/${c.project_id}` };
    },
  },

  ubah_proyek: {
    label: m("Ubah proyek", "Edit project"),
    table: "projects",
    projectRequired: true,
    note: "Isi yang berubah saja: `judul`, `status`, `mulai`, `deadline`, `scope`.",
    prepare(conn, u, chat, raw) {
      const p = projectFor(conn, u, chat, s(raw.kode_proyek, 40));
      if (!p) return { ok: false, error: "Proyek tidak ditemukan atau tidak bisa diakses pengguna ini. Isi kode_proyek." };
      const payload: Vals = {};
      const detail: string[] = [];
      const title = s(raw.judul, 200);
      if (title && title !== p.title) { payload.title = title; detail.push(`${L.title}: ${p.title} → ${title}`); }
      const st = s(raw.status, 20);
      if (st) {
        if (!isKey(PROJECT_STATUSES, st)) return { ok: false, error: `Status proyek: ${Object.keys(PROJECT_STATUSES).join(", ")}.` };
        if (st !== p.status) {
          payload.status = st;
          detail.push(`Status: ${projLabel(p.status)} → ${PROJECT_STATUSES[st]}`);
          if (st === "berjalan" && !p.dp_received) detail.push(m("Perhatian: DP belum diterima. Menyetujui berarti proyek berjalan tanpa DP.", "Note: the down payment has not been received. Approving means the project proceeds without it."));
        }
      }
      for (const [key, col, label] of [["mulai", "start_date", m("Mulai", "Start date")], ["deadline", "due_date", L.due]] as const) {
        const d = dateField(raw, key, label);
        if (!d.ok) return d;
        if (d.v !== undefined && d.v !== p[col]) { payload[col] = d.v; detail.push(`${label}: ${show(p[col])} → ${show(d.v)}`); }
      }
      if (has(raw, "scope")) {
        const scope = typeof raw.scope === "string" ? raw.scope.replace(/\r\n?/g, "\n").trim().slice(0, 8000) : "";
        if (scope && scope !== (p.scope ?? "")) { payload.scope = scope; detail.push(`${L.scope}: ${show(p.scope && p.scope.length > 120 ? `${p.scope.slice(0, 120)}…` : p.scope)} → ${scope.length > 300 ? `${scope.slice(0, 300)}…` : scope}`); }
      }
      if (!detail.length) return { ok: false, error: "Tidak ada yang berubah dari data sekarang." };
      const before: Vals = {};
      for (const k of Object.keys(payload)) before[k] = p[k as keyof Proj] as string | number | null;
      return { ok: true, p: { agency: p.agency, ownerOnly: false, targetId: p.id, projectId: p.id, payload, before, summary: m(`Ubah proyek ${p.title}`, `Edit project ${p.title}`), detail } };
    },
    apply(conn, c) {
      setColumns(conn, "projects", c.target_id!, c.payload, ["title", "status", "start_date", "due_date", "scope"]);
      return { ok: true, message: m("Proyek diperbarui.", "Project updated."), href: `/projects/${c.target_id}` };
    },
  },

  tambah_todo: {
    label: m("Tambah tugas pribadi", "Add personal task"),
    note: "Hanya di chat umum. Isi `judul`, opsional `deadline`. Disetujui pemiliknya sendiri.",
    prepare(_conn, _u, chat, raw) {
      if (chat.kind !== "umum") return { ok: false, error: "To-do pribadi hanya dari chat umum." };
      const title = s(raw.judul, 200);
      if (!title) return { ok: false, error: "Isi judul to-do-nya." };
      const due = dateField(raw, "deadline", L.due);
      if (!due.ok) return due;
      return { ok: true, p: { agency: null, ownerOnly: true, targetId: null, projectId: null, payload: { title, due_date: due.v ?? null }, before: null, summary: m(`Tugas pribadi: ${title}`, `Personal task: ${title}`), detail: [`${L.due}: ${show(due.v)}`] } };
    },
    apply(conn, c) {
      conn.prepare("INSERT INTO todos (user_id, title, due_date) VALUES (?, ?, ?)").run(c.created_by, c.payload.title, c.payload.due_date);
      return { ok: true, message: m("Tugas pribadi ditambahkan.", "Personal task added."), href: "/tasks" };
    },
  },
};
export const CHANGE_KINDS: string[] = [];

/** UPDATE kolom yang ada di payload saja; nama kolom dari daftar tetap, bukan dari isian. */
function setColumns(conn: DB, table: Table, id: number, v: Vals, allowed: string[]) {
  const cols = allowed.filter((k) => k in v);
  if (!cols.length) return;
  conn.prepare(`UPDATE ${table} SET ${cols.map((k) => `${k}=?`).join(", ")} WHERE id=?`).run(...cols.map((k) => v[k]), id);
}

/** Nilai sekarang dari kolom yang diusulkan diubah, untuk dibandingkan dengan `before`. */
function currentValues(conn: DB, c: ChangeRow): Vals | null {
  if (!c.before) return null;
  const table = CHANGES[c.kind]?.table ?? null;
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

type Raw = Omit<ChangeRow, "payload" | "before"> & { payload: string; before: string | null; creator_agency: Agency | "ALL" | null };
const parse = (conn: DB, { creator_agency, ...r }: Raw): ChangeRow => {
  const j = (t: string | null): Vals | null => {
    if (!t) return null;
    try {
      return JSON.parse(t) as Vals;
    } catch {
      return null;
    }
  };
  // Usulan lama menyimpan kode proyek. Usulan pribadi tidak punya divisi, jadi ikut divisi pembuatnya.
  const scope = r.agency ?? (creator_agency === "ALL" ? null : (creator_agency ?? ""));
  const clean = (v: string) => hideCodes(conn, scope, v);
  return { ...r, summary: clean(r.summary), detail: clean(r.detail), reason: r.reason && clean(r.reason), result: r.result && clean(r.result), payload: j(r.payload) ?? {}, before: j(r.before) };
};
const SELECT = `SELECT c.id, c.chat_id, c.message_id, c.agency, c.owner_only, c.kind, c.target_id, c.project_id, c.payload, c.before, c.summary, c.detail, c.reason,
  c.status, c.result, c.href, c.created_by, cu.name AS creator, cu.agency AS creator_agency, c.decided_by, du.name AS decider, c.created_at, c.decided_at
  FROM assistant_changes c LEFT JOIN users cu ON cu.id=c.created_by LEFT JOIN users du ON du.id=c.decided_by`;

export function getChange(conn: DB, id: number): ChangeRow | null {
  const r = conn.prepare(`${SELECT} WHERE c.id=?`).get(id) as Raw | undefined;
  return r ? parse(conn, r) : null;
}

/** Usulan satu percakapan (pemanggil sudah memastikan percakapan boleh dilihat). */
export function chatChanges(conn: DB, chatId: number): ChangeRow[] {
  return (conn.prepare(`${SELECT} WHERE c.chat_id=? ORDER BY c.id`).all(chatId) as Raw[]).map((r) => parse(conn, r));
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
  if (u.role !== "admin") return (conn.prepare(`${SELECT} WHERE c.status='menunggu' AND c.owner_only=1 AND c.created_by=? ORDER BY c.id LIMIT ?`).all(u.id, limit) as Raw[]).map((r) => parse(conn, r));
  const ag = scopeOf(u);
  return (conn
    .prepare(`${SELECT} WHERE c.status='menunggu' AND ((c.owner_only=0 AND (? IS NULL OR c.agency=?)) OR (c.owner_only=1 AND c.created_by=?)) ORDER BY c.id LIMIT ?`)
    .all(ag, ag, u.id, limit) as Raw[]).map((r) => parse(conn, r));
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
    .all(u.id, admin, ag, ag, limit) as Raw[]).map((r) => parse(conn, r));
}

/** Usulan sendiri yang masih menunggu (untuk staf di halaman Persetujuan). */
export function myPending(conn: DB, u: ChangeUser, limit = 50): ChangeRow[] {
  return (conn.prepare(`${SELECT} WHERE c.status='menunggu' AND c.created_by=? ORDER BY c.id LIMIT ?`).all(u.id, limit) as Raw[]).map((r) => parse(conn, r));
}

// ---------------------------------------------------------------- keputusan

const NOT_FOUND = m("Usulan tidak ditemukan.", "Suggestion not found.");

/**
 * Setujui: periksa hak, ambil usulan secara atomik (klik ganda / dua admin), periksa ulang akses ke
 * data dan konflik, lalu terapkan. Semua di satu transaksi; bila gagal, usulan berstatus "gagal"
 * dengan alasannya dan data tidak berubah.
 */
export function approveChange(conn: DB, u: ChangeUser, id: number): Applied {
  const c = getChange(conn, id);
  if (!c || !maySee(u, c)) return { ok: false, error: NOT_FOUND };
  if (!mayDecide(u, c)) return { ok: false, error: m("Hanya admin divisi ini yang dapat menyetujui.", "Only admins of this division can approve.") };
  if (c.status !== "menunggu") return { ok: false, error: m("Usulan ini sudah diputuskan.", "A decision has already been made on this suggestion.") };
  const spec = CHANGES[c.kind];
  const outcome = conn.transaction((): Applied => {
    if (conn.prepare("UPDATE assistant_changes SET status='disetujui' WHERE id=? AND status='menunggu'").run(id).changes !== 1) return { ok: false, error: m("Usulan ini sudah diputuskan.", "A decision has already been made on this suggestion.") };
    if (!spec) return fail(conn, u, id, m("Jenis usulan ini tidak lagi didukung.", "This type of suggestion is no longer supported."));
    // Proyek yang dituju masih ada dan masih di divisi yang sama?
    if (c.project_id !== null || spec.projectRequired) {
      const pa = c.project_id === null ? null : (conn.prepare("SELECT agency FROM projects WHERE id=?").pluck().get(c.project_id) as string | undefined);
      if (!pa || pa !== c.agency) return fail(conn, u, id, m("Proyek ini sudah tidak ada.", "This project no longer exists."));
    }
    if (c.before) {
      const now = currentValues(conn, c);
      if (!now) return fail(conn, u, id, m("Data ini sudah tidak ada.", "This record no longer exists."));
      const changed = Object.keys(c.before).filter((k) => (now[k] ?? null) !== (c.before![k] ?? null));
      if (changed.length) return fail(conn, u, id, m("Data telah diubah sejak usulan dibuat. Minta Sora mengajukan usulan baru.", "The record has changed since this was suggested. Ask Sora to submit a new suggestion."));
    }
    const r = spec.apply(conn, c, u.id);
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
  if (!mayDecide(u, c)) return { ok: false, error: m("Hanya admin divisi ini yang dapat menolak.", "Only admins of this division can reject.") };
  const ok = conn
    .prepare("UPDATE assistant_changes SET status='ditolak', result=?, decided_by=?, decided_at=datetime('now') WHERE id=? AND status='menunggu'")
    .run(s(note, 300) || null, u.id, id).changes === 1;
  return ok ? { ok: true, message: m("Usulan ditolak.", "Suggestion rejected."), href: "" } : { ok: false, error: m("Usulan ini sudah diputuskan.", "A decision has already been made on this suggestion.") };
}

/** Pengusul membatalkan usulannya sendiri selama masih menunggu. */
export function cancelChange(conn: DB, u: ChangeUser, id: number): Applied {
  const ok = conn
    .prepare("UPDATE assistant_changes SET status='batal', decided_by=?, decided_at=datetime('now') WHERE id=? AND status='menunggu' AND created_by=?")
    .run(u.id, id, u.id).changes === 1;
  return ok ? { ok: true, message: m("Usulan dibatalkan.", "Suggestion cancelled."), href: "" } : { ok: false, error: NOT_FOUND };
}

// ---------------------------------------------------------------- jenis lain (lead, konten, pembelian, invoice, petty cash)

/** Angka uang dari isian AI: bilangan bulat Rupiah, atau teks angka tanpa pemisah. */
export function rupiah(v: unknown): string | null {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return String(v);
  if (typeof v === "string" && /^\d{1,11}$/.test(v.trim())) return v.trim();
  return null;
}
/** Volume dari isian AI: angka (maks 3 desimal) jadi teks baku untuk parseQty. */
export function qtyText(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return String(Math.round(v * 1000) / 1000);
  if (typeof v === "string" && v.trim()) return v.trim().replace(",", ".");
  return null;
}
const MONEY_NOTE = "Angka uang dan jumlah hanya yang ditulis pengguna; jangan menghitung atau mengarang angka.";
const statusList = (o: Record<string, string>) => Object.keys(o).join(", ");

type Lead = { id: number; agency: Agency | null; client_name: string; contact_name: string | null; phone: string | null; city: string | null; summary: string | null; services: string | null; budget_text: string | null; deadline_text: string | null; missing_info: string | null; status: string };
const LEAD_FIELDS: [key: string, col: keyof Lead, label: string, max: number][] = [
  ["nama_klien", "client_name", m("Klien", "Client"), 200], ["kontak", "contact_name", m("Kontak", "Contact"), 200], ["telepon", "phone", m("Telepon", "Phone"), 50], ["kota", "city", m("Kota", "City"), 100],
  ["ringkasan", "summary", m("Ringkasan", "Summary"), 4000], ["layanan", "services", m("Layanan", "Services"), 500], ["budget", "budget_text", m("Anggaran menurut klien", "Budget per client"), 200],
  ["deadline_klien", "deadline_text", m("Tenggat menurut klien", "Timeline per client"), 200], ["info_kurang", "missing_info", m("Informasi yang belum tersedia", "Missing information"), 2000],
];
const cut = (t: string | null, n = 120) => (t && t.length > n ? `${t.slice(0, n)}…` : show(t));

type Content = { id: number; pid: number; project: string; agency: Agency; publish_date: string; publish_time: string | null; idea: string; caption: string | null; status: string };
/** Status konten yang boleh diusulkan. "disetujui" dan "revisi" adalah keputusan klien lewat link review. */
const CONTENT_SETTABLE = ["ide", "draf", "review_klien", "terbit"] as const;

type Buy = { id: number; pid: number; project: string; agency: Agency; item: string; spec: string | null; unit: string | null; qty_milli: number | null; unit_price: number | null; vendor: string | null; needed_by: string | null; status: string; pic_id: number | null };
function buyFor(conn: DB, id: number): Buy | null {
  return (conn
    .prepare("SELECT b.id, p.id AS pid, p.title AS project, p.agency, b.item, b.spec, b.unit, b.qty_milli, b.unit_price, b.vendor, b.needed_by, b.status, b.pic_id FROM purchases b JOIN projects p ON p.id=b.project_id WHERE b.id=?")
    .get(id) as Buy | undefined) ?? null;
}
const milliText = (q: number | null) => (q === null ? "" : String(q / 1000));

function MORE_CHANGES(): Record<string, Spec> {
  return {
    tambah_lead: {
      label: m("Tambah prospek", "Add lead"),
      note: "Isi `nama_klien`; opsional `kontak`, `telepon`, `kota`, `ringkasan`, `layanan`, `budget`, `deadline_klien` (keduanya teks kata klien), `info_kurang`, `divisi` (NRT/WPB; wajib untuk super admin).",
      prepare(_conn, u, _chat, raw) {
        const name = s(raw.nama_klien, 200);
        if (!name) return { ok: false, error: "Isi nama klien." };
        const div = s(raw.divisi, 3).toUpperCase() || (u.agency === "ALL" ? "" : u.agency);
        if (!isKey(AGENCIES, div) || !canSee(u, div)) return { ok: false, error: "Isi divisi lead: NRT atau WPB (divisi pengguna)." };
        const payload: Vals = { agency: div, client_name: name };
        const detail = [`${L.client}: ${name}`, `${L.division}: ${AGENCIES[div]}`];
        for (const [key, col, label, max] of LEAD_FIELDS.slice(1)) {
          const v = s(raw[key], max);
          if (v) { payload[col] = v; detail.push(`${label}: ${cut(v)}`); }
        }
        return { ok: true, p: { agency: div, ownerOnly: false, targetId: null, projectId: null, payload, before: null, summary: m(`Tambah prospek: ${name}`, `Add lead: ${name}`), detail } };
      },
      apply(conn, c) {
        const v = c.payload;
        const cols = ["agency", ...LEAD_FIELDS.map((f) => f[1])].filter((k) => k in v);
        const id = conn.prepare(`INSERT INTO leads (${cols.join(", ")}, owner_id) VALUES (${cols.map(() => "?").join(", ")}, ?)`).run(...cols.map((k) => v[k]), c.created_by).lastInsertRowid;
        return { ok: true, message: m("Prospek ditambahkan.", "Lead added."), href: `/leads/${id}` };
      },
    },

    ubah_lead: {
      label: m("Ubah prospek", "Edit lead"),
      table: "leads",
      note: `Isi \`lead_id\` (dari daftar_lead) dan yang berubah saja: \`status\` (${statusList(LEAD_STATUSES)}), \`nama_klien\`, \`kontak\`, \`telepon\`, \`kota\`, \`ringkasan\`, \`layanan\`, \`budget\`, \`deadline_klien\`, \`info_kurang\`, \`divisi\` (hanya untuk lead yang divisinya belum dipilah).`,
      prepare(conn, u, _chat, raw) {
        const id = typeof raw.lead_id === "number" && Number.isSafeInteger(raw.lead_id) ? raw.lead_id : 0;
        const l = conn.prepare("SELECT id, agency, client_name, contact_name, phone, city, summary, services, budget_text, deadline_text, missing_info, status FROM leads WHERE id=?").get(id) as Lead | undefined;
        if (!l || (l.agency !== null && !canSee(u, l.agency))) return { ok: false, error: "Lead tidak ditemukan. Pakai daftar_lead untuk melihat id-nya." };
        const payload: Vals = {};
        const detail: string[] = [];
        let agency = l.agency;
        if (l.agency === null) {
          const div = s(raw.divisi, 3).toUpperCase() || (u.agency === "ALL" ? "" : u.agency);
          if (!isKey(AGENCIES, div) || !canSee(u, div)) return { ok: false, error: "Lead ini belum punya divisi. Isi divisi: NRT atau WPB." };
          agency = div;
          payload.agency = div;
          detail.push(`Divisi: - → ${AGENCIES[div]}`);
        }
        const st = s(raw.status, 20);
        if (st) {
          if (!isKey(LEAD_STATUSES, st)) return { ok: false, error: `Status lead: ${statusList(LEAD_STATUSES)}.` };
          if (st !== l.status) { payload.status = st; detail.push(`Status: ${LEAD_STATUSES[l.status as keyof typeof LEAD_STATUSES] ?? l.status} → ${LEAD_STATUSES[st]}`); }
        }
        for (const [key, col, label, max] of LEAD_FIELDS) {
          const v = has(raw, key) ? s(raw[key], max) : "";
          if (v && v !== l[col]) { payload[col] = v; detail.push(`${label}: ${cut(l[col] as string | null)} → ${cut(v)}`); }
        }
        if (!Object.keys(payload).some((k) => k !== "agency")) return { ok: false, error: "Tidak ada yang berubah dari data sekarang." };
        const before: Vals = {};
        for (const k of Object.keys(payload)) before[k] = l[k as keyof Lead] as string | number | null;
        return { ok: true, p: { agency, ownerOnly: false, targetId: l.id, projectId: null, payload, before, summary: m(`Ubah prospek ${l.id}: ${l.client_name}`, `Edit lead ${l.id}: ${l.client_name}`), detail } };
      },
      apply(conn, c) {
        setColumns(conn, "leads", c.target_id!, c.payload, ["agency", "status", ...LEAD_FIELDS.map((f) => f[1])]);
        return { ok: true, message: m("Prospek diperbarui.", "Lead updated."), href: `/leads/${c.target_id}` };
      },
    },

    ubah_konten: {
      label: m("Ubah konten", "Edit content"),
      table: "content_items",
      projectRequired: true,
      note: `Isi \`konten_id\` (dari daftar_konten) dan yang berubah saja: \`tanggal\`, \`jam\` (HH:MM, WIB), \`ide\`, \`caption\`, \`status\` (${CONTENT_SETTABLE.join(", ")}; disetujui/revisi hanya dari klien).`,
      prepare(conn, u, _chat, raw) {
        const id = typeof raw.konten_id === "number" && Number.isSafeInteger(raw.konten_id) ? raw.konten_id : 0;
        const k = conn
          .prepare("SELECT c.id, p.id AS pid, p.title AS project, p.agency, c.publish_date, c.publish_time, c.idea, c.caption, c.status FROM content_items c JOIN projects p ON p.id=c.project_id WHERE c.id=?")
          .get(id) as Content | undefined;
        if (!k || !canSee(u, k.agency)) return { ok: false, error: "Konten tidak ditemukan. Pakai daftar_konten untuk melihat id-nya." };
        const payload: Vals = {};
        const detail: string[] = [];
        if (has(raw, "tanggal")) {
          const d = s(raw.tanggal, 10);
          if (!isIsoDate(d)) return { ok: false, error: "Tanggal harus YYYY-MM-DD." };
          if (d !== k.publish_date) { payload.publish_date = d; detail.push(`${L.date}: ${k.publish_date} → ${d}`); }
        }
        if (has(raw, "jam")) {
          const j = s(raw.jam, 5);
          if (!isClock(j)) return { ok: false, error: "Jam harus HH:MM (24 jam, WIB)." };
          if (j !== k.publish_time) { payload.publish_time = j; detail.push(`${L.time}: ${k.publish_time ?? "-"} → ${j} WIB`); }
        }
        const idea = typeof raw.ide === "string" ? raw.ide.trim().slice(0, 2000) : "";
        if (idea && idea !== k.idea) { payload.idea = idea; detail.push(`${L.idea}: ${cut(k.idea)} → ${cut(idea, 300)}`); }
        const cap = typeof raw.caption === "string" ? raw.caption.replace(/\r\n?/g, "\n").trim().slice(0, 4000) : "";
        if (cap && cap !== k.caption) { payload.caption = cap; detail.push(`Caption: ${cut(k.caption)} → ${cut(cap, 400)}`); }
        const st = s(raw.status, 20);
        if (st) {
          if (!(CONTENT_SETTABLE as readonly string[]).includes(st)) return { ok: false, error: `Status konten yang bisa diusulkan: ${CONTENT_SETTABLE.join(", ")}. Disetujui/revisi hanya dari klien.` };
          if (st !== k.status) { payload.status = st; detail.push(`Status: ${CONTENT_STATUSES[k.status as keyof typeof CONTENT_STATUSES] ?? k.status} → ${CONTENT_STATUSES[st as keyof typeof CONTENT_STATUSES]}`); }
        }
        if (!detail.length) return { ok: false, error: "Tidak ada yang berubah dari data sekarang." };
        const before: Vals = {};
        for (const key of Object.keys(payload)) before[key] = k[key as keyof Content] as string | number | null;
        return { ok: true, p: { agency: k.agency, ownerOnly: false, targetId: k.id, projectId: k.pid, payload, before, summary: m(`Ubah konten ${k.project} ${k.publish_date}: ${cut(k.idea, 60)}`, `Edit content ${k.project} ${k.publish_date}: ${cut(k.idea, 60)}`), detail } };
      },
      apply(conn, c) {
        setColumns(conn, "content_items", c.target_id!, c.payload, ["publish_date", "publish_time", "idea", "caption", "status"]);
        const month = String(c.payload.publish_date ?? c.before?.publish_date ?? "").slice(0, 7);
        return { ok: true, message: m("Konten diperbarui.", "Content updated."), href: `/projects/${c.project_id}/konten${month ? `?m=${month}` : ""}` };
      },
    },

    tambah_pembelian: {
      label: m("Tambah pembelian", "Add purchase"),
      projectRequired: true,
      note: `Proyek WP Build. Isi \`barang\`; opsional \`spesifikasi\`, \`satuan\`, \`jumlah\`, \`harga\` (Rupiah bulat per satuan), \`vendor\`, \`butuh\` (YYYY-MM-DD), \`status\` (${statusList(PURCHASE_STATUSES)}), \`pic\`. ${MONEY_NOTE}`,
      prepare(conn, u, chat, raw) {
        const p = projectFor(conn, u, chat, s(raw.kode_proyek, 40));
        if (!p) return { ok: false, error: "Proyek tidak ditemukan atau tidak bisa diakses pengguna ini. Isi kode_proyek." };
        if (p.agency !== "WPB") return { ok: false, error: "Pembelian hanya untuk proyek WP Build." };
        return purchasePrep(conn, p.id, p.title, p.agency, null, raw);
      },
      apply: (conn, c) => purchaseApply(conn, c),
    },

    ubah_pembelian: {
      label: m("Ubah pembelian", "Edit purchase"),
      table: "purchases",
      projectRequired: true,
      note: `Isi \`pembelian_id\` (dari anggaran_proyek) dan yang berubah saja: \`status\`, \`vendor\`, \`butuh\`, \`jumlah\`, \`harga\`, \`satuan\`, \`spesifikasi\`, \`pic\`. ${MONEY_NOTE}`,
      prepare(conn, u, _chat, raw) {
        const id = typeof raw.pembelian_id === "number" && Number.isSafeInteger(raw.pembelian_id) ? raw.pembelian_id : 0;
        const b = buyFor(conn, id);
        if (!b || !canSee(u, b.agency)) return { ok: false, error: "Pembelian tidak ditemukan. Pakai anggaran_proyek untuk melihat id-nya." };
        return purchasePrep(conn, b.pid, b.project, b.agency, b, raw);
      },
      apply: (conn, c) => purchaseApply(conn, c),
    },

    buat_invoice: {
      label: m("Buat draf invoice", "Create draft invoice"),
      note: `Invoice baru (status Draf, nomor otomatis, tidak dikirim ke klien). Bila pengguna admin divisi itu, invoice dan PDF-nya langsung dibuat tanpa kartu persetujuan; selain itu menunggu admin. Isi \`ditagih_ke\`, \`baris\` (uraian, jumlah, satuan, harga), opsional \`kode_proyek\`, \`perihal\`, \`tanggal\` (bawaan hari ini), \`jatuh_tempo\`, \`diskon\` (Rupiah), \`pajak_persen\`, \`sudah_dibayar\` (Rupiah, mis. uang muka yang sudah diterima), \`catatan\`, \`divisi\` (bila tanpa proyek; wajib untuk super admin). ${MONEY_NOTE}`,
      prepare(conn, u, chat, raw) {
        const code = s(raw.kode_proyek, 40);
        const p = code || (chat.projectId && !has(raw, "divisi")) ? projectFor(conn, u, chat, code) : null;
        if (code && !p) return { ok: false, error: "Proyek tidak ditemukan atau tidak bisa diakses pengguna ini." };
        const div = p?.agency ?? (s(raw.divisi, 3).toUpperCase() || (u.agency === "ALL" ? "" : u.agency));
        if (!isKey(AGENCIES, div) || !canSee(u, div)) return { ok: false, error: "Isi divisi invoice: NRT atau WPB." };
        const billed = s(raw.ditagih_ke, 200);
        if (!billed) return { ok: false, error: "Isi nama yang ditagih (ditagih_ke)." };
        const rows = Array.isArray(raw.baris) ? raw.baris.slice(0, MAX_INVOICE_ITEMS + 1) : [];
        if (!rows.length) return { ok: false, error: "Isi minimal satu baris tagihan (uraian, jumlah, harga)." };
        if (rows.length > MAX_INVOICE_ITEMS) return { ok: false, error: `Maksimal ${MAX_INVOICE_ITEMS} baris.` };
        const items: ItemInput[] = [];
        const detail = [`${L.division}: ${AGENCIES[div]}`, `${L.billed}: ${billed}`];
        for (const [n, r] of rows.entries()) {
          const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
          const description = s(o.uraian, 300);
          const qty = qtyText(o.jumlah);
          const price = rupiah(o.harga);
          const q = parseQty(qty);
          if (!description || !qty || !q.ok || !q.value || price === null) return { ok: false, error: `Baris ${n + 1}: isi uraian, jumlah (angka > 0), dan harga (Rupiah bulat dari pengguna).` };
          items.push({ description, unit: s(o.satuan, 30) || null, qty, price });
          detail.push(`- ${description}: ${fmtQty(q.value)} ${s(o.satuan, 30)} x ${fmtRp(Number(price))} = ${fmtRp(lineTotal(q.value, Number(price)))}`);
        }
        const issue = s(raw.tanggal, 10) || todayWIB();
        const due = s(raw.jatuh_tempo, 10) || null;
        if (!isIsoDate(issue) || (due !== null && !isIsoDate(due))) return { ok: false, error: "Tanggal harus YYYY-MM-DD." };
        const subject = s(raw.perihal, 200);
        detail.splice(2, 0, ...(subject ? [`${L.subject}: ${subject}`] : []), `${L.date}: ${issue}${due ? m(`, jatuh tempo ${due}`, `, due ${due}`) : ""}`);
        const payload: Vals = { agency: div, project_id: p?.id ?? null, billed_to: billed, subject, issue_date: issue, due_date: due, items: JSON.stringify(items) };
        for (const [key, label] of [["diskon", L.discount], ["sudah_dibayar", L.paid]] as const) {
          if (!has(raw, key)) continue;
          const v = rupiah(raw[key]);
          if (v === null) return { ok: false, error: `${key} harus Rupiah bulat dari pengguna.` };
          payload[key] = v;
          detail.push(`${label}: ${fmtRp(Number(v))}`);
        }
        if (has(raw, "pajak_persen")) {
          payload.pajak_persen = String(raw.pajak_persen);
          detail.push(`${L.tax}: ${payload.pajak_persen}%`);
        }
        const note = typeof raw.catatan === "string" ? raw.catatan.trim().slice(0, 1000) : "";
        if (note) { payload.note = note; detail.push(`${L.note}: ${note}`); }
        // Aturan lengkap (tanggal, pajak, diskon, total) dari lib/invoices.ts, tanpa menyimpan.
        const err = dryRun(conn, () => createInvoice(conn, invoiceInput(payload, items), u.id));
        if (err) return { ok: false, error: err };
        return { ok: true, p: { agency: div, ownerOnly: false, targetId: null, projectId: p?.id ?? null, payload, before: null, summary: m(`Draf invoice ${AGENCIES[div]}: ${billed}`, `Draft invoice, ${AGENCIES[div]}: ${billed}`), detail } };
      },
      apply(conn, c, approverId) {
        const v = c.payload;
        let items: ItemInput[] = [];
        try {
          items = JSON.parse(String(v.items)) as typeof items;
        } catch {
          return { ok: false, error: m("Data baris invoice tidak valid.", "The invoice line item data is invalid.") };
        }
        const r = createInvoice(conn, invoiceInput(v, items), c.created_by ?? approverId);
        if (!r.ok) return r;
        const row = conn.prepare("SELECT agency, seq, year FROM invoices WHERE id=?").get(r.id) as { agency: string; seq: number; year: number };
        return { ok: true, message: m(`Draf invoice ${invoiceCode(row.agency, row.seq, row.year)} telah dibuat. Periksa sebelum dikirim.`, `Draft invoice ${invoiceCode(row.agency, row.seq, row.year)} created. Review it before sending.`), href: `/invoice/${r.id}` };
      },
    },

    catat_petty_cash: {
      label: m("Catat kas kecil", "Record petty cash"),
      note: `Isi \`jenis\` (keluar atau isi), \`nominal\` (Rupiah bulat), \`keperluan\`, \`kategori\` (wajib untuk keluar, isi namanya; bila tidak ada, pilihannya disebutkan di pesan galat), opsional \`tanggal\` (bawaan hari ini, tidak boleh setelah hari ini), \`kode_proyek\`, \`divisi\` (wajib untuk super admin bila tanpa proyek). ${MONEY_NOTE}`,
      prepare(conn, u, chat, raw) {
        const code = s(raw.kode_proyek, 40);
        const p = code ? projectFor(conn, u, chat, code) : null;
        if (code && !p) return { ok: false, error: "Proyek tidak ditemukan atau tidak bisa diakses pengguna ini." };
        const div = p?.agency ?? (s(raw.divisi, 3).toUpperCase() || (u.agency === "ALL" ? "" : u.agency));
        if (!isKey(AGENCIES, div) || !canSee(u, div)) return { ok: false, error: "Isi divisi: NRT atau WPB. Transaksi divisi kas kecil lain hanya bisa dicatat di menu Kas kecil." };
        const kind = s(raw.jenis, 10);
        const amount = rupiah(raw.nominal);
        const description = s(raw.keperluan, 200);
        const catName = kind === "keluar" ? s(raw.kategori, 60) : "";
        const category = catName ? categoryByName(conn, catName) : null;
        if (kind === "keluar" && !category) return { ok: false, error: `Isi kategori dengan salah satu nama ini: ${listCategories(conn).map((c) => c.name).join(", ")}.` };
        const date = s(raw.tanggal, 10) || todayWIB();
        const input = { kind, date, amount, description, category, projectId: p?.id ?? null, note: null };
        // Validasi lengkap dari lib/pettyCash.ts tanpa menyimpan (transaksi dibatalkan).
        const err = dryRun(conn, () => createPetty(conn, div, input, u.id));
        if (err) return { ok: false, error: err };
        const payload: Vals = { agency: div, kind, date, amount, description, category, project_id: p?.id ?? null };
        const detail = [`${PETTY_KINDS[kind as keyof typeof PETTY_KINDS]} ${fmtRp(Number(amount))}`, `${L.date}: ${date}`, `${L.purpose}: ${description}`, ...(category ? [`${L.category}: ${categoryNamer(conn)(category)}`] : []), ...(p ? [`${L.project}: ${p.title}`] : []), `${L.division}: ${AGENCIES[div]}`];
        return { ok: true, p: { agency: div, ownerOnly: false, targetId: null, projectId: p?.id ?? null, payload, before: null, summary: m(`Kas kecil ${AGENCIES[div]}: ${description}`, `Petty cash, ${AGENCIES[div]}: ${description}`), detail } };
      },
      apply(conn, c, approverId) {
        const v = c.payload;
        const r = createPetty(conn, v.agency as Agency, {
          kind: String(v.kind), date: String(v.date), amount: String(v.amount), description: String(v.description),
          category: (v.category as string | null) ?? null, projectId: (v.project_id as number | null) ?? null, note: null,
        }, c.created_by ?? approverId);
        if (!r.ok) return r;
        return { ok: true, message: m("Transaksi kas kecil dicatat.", "Petty cash transaction recorded."), href: `/petty-cash?bulan=${String(v.date).slice(0, 7)}` };
      },
    },
  };
}

/** Isi usulan buat_invoice -> isian createInvoice. */
function invoiceInput(v: Vals, items: ItemInput[]): InvoiceInput {
  const text = (k: string) => (v[k] === null || v[k] === undefined ? null : String(v[k]));
  return {
    agency: v.agency as Agency, seq: null, projectId: (v.project_id as number | null) ?? null, billedTo: text("billed_to"), subject: text("subject"),
    issueDate: text("issue_date"), dueDate: text("due_date"), note: text("note"), discount: text("diskon"), taxPct: text("pajak_persen"), paid: text("sudah_dibayar"), items,
  };
}

/** Jalankan fn di transaksi yang selalu dibatalkan; kembalikan pesan errornya bila ditolak. */
function dryRun(conn: DB, fn: () => { ok: boolean; error?: string }): string | null {
  let err: string | null = null;
  const ROLLBACK = new Error("dry-run");
  try {
    conn.transaction(() => {
      const r = fn();
      if (!r.ok) err = r.error ?? "Isian tidak valid.";
      throw ROLLBACK;
    })();
  } catch (e) {
    if (e !== ROLLBACK) throw e;
  }
  return err;
}

function purchasePrep(conn: DB, projectId: number, project: string, agency: Agency, cur: Buy | null, raw: Record<string, unknown>): Prep {
  const payload: Vals = {};
  const detail: string[] = [];
  const item = s(raw.barang, 200);
  if (!cur && !item) return { ok: false, error: "Isi nama barang/jasa (barang)." };
  if (item && item !== cur?.item) { payload.item = item; detail.push(cur ? `${L.item}: ${cur.item} → ${item}` : `${L.item}: ${item}`); }
  for (const [key, col, label, max] of [["spesifikasi", "spec", m("Spesifikasi", "Specification"), 500], ["satuan", "unit", m("Satuan", "Unit"), 20], ["vendor", "vendor", "Vendor", 120]] as const) {
    const v = s(raw[key], max);
    if (v && v !== cur?.[col]) { payload[col] = v; detail.push(`${label}: ${cur ? `${show(cur[col])} → ` : ""}${v}`); }
  }
  if (has(raw, "jumlah")) {
    const q = parseQty(qtyText(raw.jumlah));
    if (!q.ok || q.value === null) return { ok: false, error: "Jumlah harus angka (maks 3 desimal)." };
    if (q.value !== cur?.qty_milli) { payload.qty_milli = q.value; detail.push(`${L.qty}: ${cur ? `${fmtQty(cur.qty_milli)} → ` : ""}${fmtQty(q.value)}`); }
  }
  if (has(raw, "harga")) {
    const pr = rupiah(raw.harga);
    if (pr === null || !parsePrice(pr).ok) return { ok: false, error: "Harga harus Rupiah bulat dari pengguna, tanpa titik atau koma." };
    if (Number(pr) !== cur?.unit_price) { payload.unit_price = Number(pr); detail.push(`${L.price}: ${cur ? `${fmtRp(cur.unit_price)} → ` : ""}${fmtRp(Number(pr))}`); }
  }
  const need = dateFieldRaw(raw, "butuh");
  if (need === false) return { ok: false, error: "Tanggal butuh harus YYYY-MM-DD." };
  if (need !== undefined && need !== (cur?.needed_by ?? null)) { payload.needed_by = need; detail.push(`${L.need}: ${cur ? `${show(cur.needed_by)} → ` : ""}${show(need)}`); }
  const st = s(raw.status, 20);
  if (st) {
    if (!isKey(PURCHASE_STATUSES, st)) return { ok: false, error: `Status pembelian: ${statusList(PURCHASE_STATUSES)}.` };
    if (st !== cur?.status) { payload.status = st; detail.push(`Status: ${cur ? `${PURCHASE_STATUSES[cur.status as keyof typeof PURCHASE_STATUSES] ?? cur.status} → ` : ""}${PURCHASE_STATUSES[st]}`); }
  }
  const pic = picField(conn, raw, agency);
  if (!pic.ok) return pic;
  if (pic.v !== undefined && pic.v !== (cur?.pic_id ?? null)) { payload.pic_id = pic.v; detail.push(`${L.pic}: ${cur ? `${userName(conn, cur.pic_id)} → ` : ""}${pic.v === null ? "-" : pic.name}`); }
  if (!detail.length) return { ok: false, error: "Tidak ada yang berubah dari data sekarang." };
  let before: Vals | null = null;
  if (cur) {
    before = {};
    for (const k of Object.keys(payload)) before[k] = cur[k as keyof Buy] as string | number | null;
  }
  return {
    ok: true,
    p: { agency, ownerOnly: false, targetId: cur?.id ?? null, projectId, payload, before, summary: cur ? m(`Ubah pembelian ${project}: ${cur.item}`, `Edit purchase in ${project}: ${cur.item}`) : m(`Tambah pembelian ${project}: ${item}`, `Add purchase to ${project}: ${item}`), detail },
  };
}

function purchaseApply(conn: DB, c: ChangeRow): Applied {
  const cur = c.target_id !== null ? buyFor(conn, c.target_id) : null;
  if (c.target_id !== null && !cur) return { ok: false, error: m("Pembelian ini sudah dihapus.", "This purchase has been deleted.") };
  const v = { ...(cur ?? {}), ...c.payload } as Record<string, string | number | null>;
  const r = savePurchase(conn, c.project_id!, c.target_id, {
    item: (v.item as string | null) ?? null, spec: (v.spec as string | null) ?? null, unit: (v.unit as string | null) ?? null,
    qty: milliText((v.qty_milli as number | null) ?? null), price: v.unit_price === null || v.unit_price === undefined ? null : String(v.unit_price),
    vendor: (v.vendor as string | null) ?? null, neededBy: (v.needed_by as string | null) ?? null, status: (v.status as string | null) ?? "rencana", picId: (v.pic_id as number | null) ?? null,
  });
  if (!r.ok) return r;
  return { ok: true, message: cur ? m("Pembelian diperbarui.", "Purchase updated.") : m("Pembelian ditambahkan.", "Purchase added."), href: `/projects/${c.project_id}/anggaran` };
}

/** Seperti dateField tapi hasilnya ringkas: undefined = tidak diubah, null = dikosongkan, false = salah format. */
function dateFieldRaw(raw: Record<string, unknown>, key: string): string | null | undefined | false {
  const d = dateField(raw, key, key);
  return d.ok ? d.v : false;
}

// Didaftarkan di akhir modul: MORE_CHANGES memakai konstanta yang dideklarasikan di atasnya.
Object.assign(CHANGES, MORE_CHANGES());
CHANGE_KINDS.push(...Object.keys(CHANGES));

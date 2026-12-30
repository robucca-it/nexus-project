"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { db, createProject } from "@/lib/db";
import { currentUser, requireUser, startSession, endSession, type SessionUser } from "@/lib/auth";
import { DUMMY_HASH, verifyPassword } from "@/lib/password";
import { dropPush, PUSH_COOKIE } from "@/lib/push";
import { FailLimiter } from "@/lib/ratelimit";
import { canAccess, canTouch } from "@/lib/access";
import { brandForClient, brandOptionsFor, setProjectBrand } from "@/lib/brands";
import { renameProjectClient } from "@/lib/clients";
import { deleteProject, mayDeleteProject } from "@/lib/projectDelete";
import { objectStore, StoreError } from "@/lib/storage";
import {
  AGENCIES,
  PROJECT_KINDS,
  TASK_STATUSES,
  isKey,
  type Agency,
} from "@/lib/config";
import { intOrNull, isIsoDate, str } from "@/lib/util";
import { m, plural } from "@/lib/i18n";

function fail(path: string, msg: string): never {
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}err=${encodeURIComponent(msg)}`);
}
function dateOrNull(fd: FormData, key: string): string | null {
  const v = str(fd, key, 10);
  return v && isIsoDate(v) ? v : null;
}
/** Assignee hanya user yang boleh melihat proyek itu (divisi yang sama atau ALL); selain itu kosong. */
function assigneeFor(projectId: number, fd: FormData): number | null {
  const uid = intOrNull(fd, "assignee_id");
  if (!uid) return null;
  const ok = db()
    .prepare("SELECT 1 FROM users u JOIN projects p ON p.id=? WHERE u.id=? AND (u.agency='ALL' OR u.agency=p.agency)")
    .get(projectId, uid);
  return ok ? uid : null;
}

/** Brand pilihan untuk proyek baru; harus aktif dan satu divisi dengan proyeknya. null = tanpa brand, "auto" = ikut klien. */
function brandFor(user: SessionUser, agency: Agency, fd: FormData, back: string): number | null | "auto" {
  if (fd.get("brand_id") === "none") return null;
  const id = intOrNull(fd, "brand_id");
  if (!id) return "auto";
  if (!brandOptionsFor(db(), user, agency).some((b) => b.id === id)) fail(back, m("Brand dan proyek harus berada dalam divisi yang sama.", "The brand and project must belong to the same division."));
  return id;
}

// ---------- Auth ----------
// Batas gagal login per 15 menit: per email (tidak bisa dipalsukan) dan per IP.
const LOGIN_WINDOW_MS = 15 * 60_000;
const byEmail = new FailLimiter(10, LOGIN_WINDOW_MS);
const byIp = new FailLimiter(50, LOGIN_WINDOW_MS);

/**
 * IP klien dari reverse proxy (Railway, Fly, nginx). Diambil entri TERAKHIR
 * X-Forwarded-For, yang ditambahkan proxy kita sendiri; entri di depannya bisa
 * dipalsukan klien. Tanpa proxy tidak ada header ini, dan hanya batas per email yang berlaku.
 */
async function clientIp(): Promise<string | null> {
  const h = await headers();
  const fly = h.get("fly-client-ip");
  if (fly) return fly.trim();
  const xff = h.get("x-forwarded-for");
  const last = xff?.split(",").pop()?.trim();
  return last || h.get("x-real-ip")?.trim() || null;
}

export async function login(fd: FormData) {
  const email = (str(fd, "email", 200) ?? "").toLowerCase();
  const password = ((fd.get("password") as string | null) ?? "").slice(0, 1000);
  const ip = await clientIp();
  const emailKey = `e:${email}`;
  const ipKey = ip ? `i:${ip}` : null;
  if (byEmail.blocked(emailKey) || (ipKey && byIp.blocked(ipKey)))
    fail("/login", m("Terlalu banyak percobaan gagal. Coba lagi dalam 15 menit.", "Too many failed attempts. Try again in 15 minutes."));
  const row = db().prepare("SELECT id, password_hash FROM users WHERE email = ?").get(email) as
    | { id: number; password_hash: string }
    | undefined;
  // Verifikasi selalu dijalankan (hash pengganti bila email tidak ada) supaya waktu jawaban
  // dan pesannya sama: tidak membocorkan email mana yang terdaftar.
  const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || !ok) {
    byEmail.fail(emailKey);
    if (ipKey) byIp.fail(ipKey);
    fail("/login", m("Email atau kata sandi salah.", "Incorrect email or password."));
  }
  byEmail.reset(emailKey);
  await startSession(row.id);
  redirect("/");
}

export async function logout() {
  // Perangkat yang sudah keluar tidak boleh terus menampilkan isi chat.
  const [user, jar] = [await currentUser(), await cookies()];
  const device = jar.get(PUSH_COOKIE)?.value;
  if (user && device) dropPush(db(), user.id, device);
  jar.delete(PUSH_COOKIE);
  await endSession();
  redirect("/login");
}

// ---------- Proyek ----------
export async function createProjectAction(fd: FormData) {
  const user = await requireUser();
  const agency = str(fd, "agency", 3);
  const kind = str(fd, "kind", 20);
  const title = str(fd, "title", 200);
  const clientName = str(fd, "client_name", 200);
  if (!isKey(AGENCIES, agency) || !isKey(PROJECT_KINDS, kind) || !title || !clientName)
    fail("/projects?baru=1", m("Divisi, jenis, judul, dan nama klien wajib diisi.", "Division, type, title, and client name are required."));
  if (!canAccess(user, agency)) fail("/projects?baru=1", m("Anda hanya dapat membuat proyek untuk divisi Anda.", "You can only create projects for your own division."));
  const choice = brandFor(user, agency, fd, "/projects?baru=1");
  const conn = db();
  const p = conn.transaction(() => {
    const existing = conn.prepare("SELECT id FROM clients WHERE name = ? COLLATE NOCASE").get(clientName) as
      | { id: number }
      | undefined;
    const clientId = existing?.id ?? Number(conn.prepare("INSERT INTO clients (name) VALUES (?)").run(clientName).lastInsertRowid);
    const auto = choice === "auto" ? brandForClient(conn, user, agency, clientId) : null;
    if (auto && !auto.ok) fail("/projects?baru=1", auto.error); // transaksi batal: klien baru tidak ikut tersimpan
    const brandId = choice === "auto" ? auto?.id : choice;
    const created = createProject(conn, {
      agency,
      clientId,
      title,
      kind,
      scope: str(fd, "scope"),
    });
    if (brandId) setProjectBrand(conn, user, created.id, brandId);
    return { id: created.id, newBrand: auto?.created };
  })();
  redirect(`/projects/${p.id}${p.newBrand ? `?ok=${encodeURIComponent(m(`Proyek dan brand ${p.newBrand} dibuat.`, `Project and brand ${p.newBrand} created.`))}` : ""}`);
}

export async function updateProject(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  if (!canTouch(db(), user, "project", id)) fail("/projects", m("Proyek tidak ditemukan.", "Project not found."));
  const back = `/projects/${id}`;
  // Nama klien lebih dulu: bila ditolak, tidak ada yang tersimpan. Ruang umum tidak mengirim kolom ini.
  const r = fd.has("client_name") ? renameProjectClient(db(), user, id!, str(fd, "client_name", 300)) : null;
  if (r && !r.ok) fail(`${back}?buka=ubah`, r.error);
  db().prepare("UPDATE projects SET title=?, scope=? WHERE id=?").run(str(fd, "title", 200) ?? "(tanpa judul)", str(fd, "scope"), id);
  const n = r?.projects ?? 0;
  revalidatePath("/", "layout");
  redirect(`${back}?ok=${encodeURIComponent(n > 1 ? m(`Tersimpan. Nama klien berubah di ${n} proyek.`, `Saved. The client name changed in ${n} projects.`) : m("Tersimpan.", "Saved."))}`);
}

/** Aktifkan kembali proyek yang diarsipkan sebelum fitur arsip dihapus (2026-12-30). */
export async function reactivateProject(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  if (!canTouch(db(), user, "project", id)) fail("/projects", m("Proyek tidak ditemukan.", "Project not found."));
  db().prepare("UPDATE projects SET status='berjalan' WHERE id=?").run(id);
  redirect(`/projects/${id}?ok=${encodeURIComponent(m("Proyek diaktifkan kembali.", "Project reactivated."))}`);
}

/**
 * Hapus proyek permanen. Hanya admin divisi proyek itu (atau super admin), dan hanya bila nama
 * proyek diketik ulang. Detail urutan dan pengamannya di lib/projectDelete.ts.
 */
export async function deleteProjectAction(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  const conn = db();
  if (!canTouch(conn, user, "project", id)) fail("/projects", m("Proyek tidak ditemukan.", "Project not found."));
  const back = `/projects/${id}`;
  if (!mayDeleteProject(user)) fail(back, m("Hanya admin yang dapat menghapus proyek.", "Only admins can delete projects."));
  let r;
  try {
    r = await deleteProject(conn, objectStore(), id!, fd.get("confirm_name"));
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[hapus proyek]", e);
    fail(back, m("Penyimpanan tidak dapat dihubungi dan sebagian file belum terhapus. Tautan klien sudah dicabut. Coba hapus kembali nanti.", "Storage is unavailable and some files were not deleted. Client links have been revoked. Try deleting again later."));
  }
  if (!r.ok) fail(back, r.error);
  console.info(`[hapus proyek] ${r.code} (id ${id}) dihapus oleh user ${user.id} (${user.email})`);
  revalidatePath("/", "layout");
  redirect(`/projects?ok=${encodeURIComponent(m(`Proyek ${r.title} telah dihapus.`, `Project ${r.title} deleted.`))}`);
}

// ---------- Tugas ----------
export async function addTask(fd: FormData) {
  const user = await requireUser();
  const projectId = intOrNull(fd, "project_id");
  if (!projectId || !canTouch(db(), user, "project", projectId)) fail("/projects", m("Proyek tidak ditemukan.", "Project not found."));
  const title = str(fd, "title", 300);
  if (!title) fail(`/projects/${projectId}`, m("Judul tugas wajib diisi.", "Task title is required."));
  db()
    .prepare("INSERT INTO tasks (project_id, title, assignee_id, due_date) VALUES (?, ?, ?, ?)")
    .run(projectId, title, assigneeFor(projectId, fd), dateOrNull(fd, "due_date"));
  revalidatePath(`/projects/${projectId}`);
}

export async function updateTask(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  const status = str(fd, "status", 30);
  if (!id || !isKey(TASK_STATUSES, status) || !canTouch(db(), user, "task", id)) return;
  const projectId = db().prepare("SELECT project_id FROM tasks WHERE id=?").pluck().get(id) as number;
  db()
    .prepare("UPDATE tasks SET status=?, assignee_id=?, due_date=? WHERE id=?")
    .run(status, assigneeFor(projectId, fd), dateOrNull(fd, "due_date"), id);
  revalidatePath("/", "layout");
}

/** Centang di daftar deadline dashboard: hanya status yang berubah, PIC dan deadline tetap. */
export async function setTaskStatus(id: number, status: string): Promise<boolean> {
  const user = await requireUser();
  if (!Number.isSafeInteger(id) || !isKey(TASK_STATUSES, status) || !canTouch(db(), user, "task", id)) return false;
  db().prepare("UPDATE tasks SET status=? WHERE id=?").run(status, id);
  revalidatePath("/", "layout");
  return true;
}

export async function deleteTask(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  if (canTouch(db(), user, "task", id)) db().prepare("DELETE FROM tasks WHERE id=?").run(id);
  revalidatePath("/", "layout");
}

// ---------- Konten (Studio Narta): simpan dan kirim ada di app/projects/[id]/konten/actions.ts ----------

export async function deleteContent(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  if (canTouch(db(), user, "content", id)) db().prepare("DELETE FROM content_items WHERE id=?").run(id);
  revalidatePath("/", "layout");
}

export async function revokeReviewLink(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  if (canTouch(db(), user, "review_link", id)) db().prepare("UPDATE review_links SET revoked=1 WHERE id=?").run(id);
  revalidatePath("/", "layout");
}

export async function saveReport(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  const body = str(fd, "body", 20000);
  if (id && body && canTouch(db(), user, "report", id)) db().prepare("UPDATE reports SET body=? WHERE id=?").run(body, id);
  revalidatePath("/", "layout");
}

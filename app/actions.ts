"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { db, createProject } from "@/lib/db";
import { requireUser, startSession, endSession, type SessionUser } from "@/lib/auth";
import { DUMMY_HASH, verifyPassword } from "@/lib/password";
import { FailLimiter } from "@/lib/ratelimit";
import { canAccess, canTouch } from "@/lib/access";
import { brandOptionsFor, setProjectBrand } from "@/lib/brands";
import { deleteProject, mayDeleteProject } from "@/lib/projectDelete";
import { objectStore, StoreError } from "@/lib/storage";
import { newReviewToken, normalizeHashtags, pillarsFromForm, saveContentEdit } from "@/lib/content";
import {
  AGENCIES,
  CONTENT_STATUSES,
  LEAD_STATUSES,
  PROJECT_KINDS,
  PROJECT_STATUSES,
  REVIEW_LINK_DAYS,
  TASK_STATUSES,
  isKey,
  type Agency,
} from "@/lib/config";
import { intOrNull, isIsoDate, str } from "@/lib/util";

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

/** Brand pilihan untuk proyek baru; harus aktif dan satu divisi dengan proyeknya. null = tanpa brand. */
function brandFor(user: SessionUser, agency: Agency, fd: FormData, back: string): number | null {
  const id = intOrNull(fd, "brand_id");
  if (id && !brandOptionsFor(db(), user, agency).some((b) => b.id === id)) fail(back, "Brand dan proyek harus satu divisi.");
  return id || null;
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
    fail("/login", "Terlalu banyak percobaan gagal. Coba lagi 15 menit lagi.");
  const row = db().prepare("SELECT id, password_hash FROM users WHERE email = ?").get(email) as
    | { id: number; password_hash: string }
    | undefined;
  // Verifikasi selalu dijalankan (hash pengganti bila email tidak ada) supaya waktu jawaban
  // dan pesannya sama: tidak membocorkan email mana yang terdaftar.
  const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || !ok) {
    byEmail.fail(emailKey);
    if (ipKey) byIp.fail(ipKey);
    fail("/login", "Email atau password salah.");
  }
  byEmail.reset(emailKey);
  await startSession(row.id);
  redirect("/");
}

export async function logout() {
  await endSession();
  redirect("/login");
}

// ---------- Lead ----------
export async function createLeadManual(fd: FormData) {
  const user = await requireUser();
  const name = str(fd, "client_name", 200);
  if (!name) fail("/leads", "Nama klien belum diisi.");
  const agency = str(fd, "agency", 3);
  const info = db()
    .prepare("INSERT INTO leads (agency, client_name, phone, summary, owner_id) VALUES (?, ?, ?, ?, ?)")
    .run(isKey(AGENCIES, agency) ? agency : null, name, str(fd, "phone", 50), str(fd, "summary"), user.id);
  redirect(`/leads/${info.lastInsertRowid}`);
}

export async function updateLead(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  if (!id || !canTouch(db(), user, "lead", id)) fail("/leads", "Lead nggak ketemu.");
  const back = `/leads/${id}`;
  const name = str(fd, "client_name", 200);
  if (!name) fail(back, "Nama klien belum diisi.");
  const agency = str(fd, "agency", 3);
  const status = str(fd, "status", 30);
  if (!isKey(LEAD_STATUSES, status)) fail(back, "Status nggak valid.");
  db()
    .prepare(
      `UPDATE leads SET agency=?, client_name=?, contact_name=?, phone=?, city=?, summary=?, services=?,
         budget_text=?, deadline_text=?, missing_info=?, status=? WHERE id=?`,
    )
    .run(
      isKey(AGENCIES, agency) ? agency : null,
      name,
      str(fd, "contact_name", 200),
      str(fd, "phone", 50),
      str(fd, "city", 100),
      str(fd, "summary"),
      str(fd, "services", 500),
      str(fd, "budget_text", 200),
      str(fd, "deadline_text", 200),
      str(fd, "missing_info"),
      status,
      id,
    );
  redirect(`${back}?ok=Tersimpan`);
}

export async function convertLead(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  const kind = str(fd, "kind", 20);
  const conn = db();
  const lead = conn.prepare("SELECT * FROM leads WHERE id = ?").get(id) as Record<string, string | number | null> | undefined;
  if (!lead || !canAccess(user, lead.agency as string | null, true)) fail("/leads", "Lead nggak ketemu.");
  const back = `/leads/${id}`;
  if (lead.project_id) redirect(`/projects/${lead.project_id}`);
  if (!isKey(AGENCIES, lead.agency)) fail(back, "Pilih agency-nya dulu (NRT/WPB).");
  if (!canAccess(user, lead.agency)) fail(back, "Lead ini punya divisi lain.");
  if (!isKey(PROJECT_KINDS, kind)) fail(back, "Pilih jenis proyek.");
  const agency = lead.agency;
  const brandId = brandFor(user, agency, fd, back);
  const projectId = conn.transaction(() => {
    const client = conn
      .prepare("INSERT INTO clients (name, contact_name, phone, city) VALUES (?, ?, ?, ?)")
      .run(lead.client_name, lead.contact_name, lead.phone, lead.city);
    const p = createProject(conn, {
      agency,
      clientId: Number(client.lastInsertRowid),
      title: `${lead.client_name} - ${lead.services || "Proyek"}`.slice(0, 200),
      kind,
      scope: (lead.summary as string | null) ?? null,
    });
    if (brandId) setProjectBrand(conn, user, p.id, brandId);
    conn.prepare("UPDATE leads SET status='deal', project_id=? WHERE id=?").run(p.id, id);
    return p.id;
  })();
  redirect(`/projects/${projectId}`);
}

// ---------- Proyek ----------
export async function createProjectAction(fd: FormData) {
  const user = await requireUser();
  const agency = str(fd, "agency", 3);
  const kind = str(fd, "kind", 20);
  const title = str(fd, "title", 200);
  const clientName = str(fd, "client_name", 200);
  if (!isKey(AGENCIES, agency) || !isKey(PROJECT_KINDS, kind) || !title || !clientName)
    fail("/projects", "Agency, jenis, judul, dan nama klien wajib diisi.");
  if (!canAccess(user, agency)) fail("/projects", "Kamu cuma bisa bikin proyek untuk divisi kamu.");
  const brandId = brandFor(user, agency, fd, "/projects");
  const conn = db();
  const p = conn.transaction(() => {
    const existing = conn.prepare("SELECT id FROM clients WHERE name = ? COLLATE NOCASE").get(clientName) as
      | { id: number }
      | undefined;
    const clientId = existing?.id ?? Number(conn.prepare("INSERT INTO clients (name) VALUES (?)").run(clientName).lastInsertRowid);
    const created = createProject(conn, {
      agency,
      clientId,
      title,
      kind,
      scope: str(fd, "scope"),
      startDate: dateOrNull(fd, "start_date"),
      dueDate: dateOrNull(fd, "due_date"),
    });
    if (brandId) setProjectBrand(conn, user, created.id, brandId);
    return created;
  })();
  redirect(`/projects/${p.id}`);
}

export async function updateProject(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  if (!canTouch(db(), user, "project", id)) fail("/projects", "Proyek nggak ketemu.");
  const back = `/projects/${id}`;
  const status = str(fd, "status", 30);
  if (!id || !isKey(PROJECT_STATUSES, status)) fail(back, "Data nggak valid.");
  const dp = fd.get("dp_received") === "on" ? 1 : 0;
  // Aturan bisnis yang diusulkan (belum dikonfirmasi client): proyek tidak boleh "berjalan" sebelum DP diterima.
  if (status === "berjalan" && !dp && fd.get("override_dp") !== "on")
    fail(back, "DP belum masuk. Centang 'Lanjut tanpa DP' kalau udah di-approve.");
  db()
    .prepare("UPDATE projects SET title=?, status=?, scope=?, dp_received=?, revision_limit=?, start_date=?, due_date=? WHERE id=?")
    .run(
      str(fd, "title", 200) ?? "(tanpa judul)",
      status,
      str(fd, "scope"),
      dp,
      intOrNull(fd, "revision_limit"),
      dateOrNull(fd, "start_date"),
      dateOrNull(fd, "due_date"),
      id,
    );
  redirect(`${back}?ok=Tersimpan`);
}

/**
 * Hapus proyek permanen. Hanya admin divisi proyek itu (atau super admin), dan hanya bila kode
 * proyek diketik ulang. Detail urutan dan pengamannya di lib/projectDelete.ts.
 */
export async function deleteProjectAction(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  const conn = db();
  if (!canTouch(conn, user, "project", id)) fail("/projects", "Proyek nggak ketemu.");
  const back = `/projects/${id}`;
  if (!mayDeleteProject(user)) fail(back, "Hapus proyek khusus admin.");
  let r;
  try {
    r = await deleteProject(conn, objectStore(), id!, fd.get("confirm_code"));
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[hapus proyek]", e);
    fail(back, "Storage lagi nggak bisa dihubungi, sebagian file belum kehapus. Link klien udah dicabut. Coba hapus lagi nanti.");
  }
  if (!r.ok) fail(back, r.error);
  console.info(`[hapus proyek] ${r.code} (id ${id}) dihapus oleh user ${user.id} (${user.email})`);
  revalidatePath("/", "layout");
  redirect(`/projects?ok=${encodeURIComponent(`Proyek ${r.code} dihapus.`)}`);
}

// ---------- Tugas ----------
export async function addTask(fd: FormData) {
  const user = await requireUser();
  const projectId = intOrNull(fd, "project_id");
  if (!projectId || !canTouch(db(), user, "project", projectId)) fail("/projects", "Proyek nggak ketemu.");
  const title = str(fd, "title", 300);
  if (!title) fail(`/projects/${projectId}`, "Judul tugas belum diisi.");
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

// ---------- Konten (Studio Narta) ----------
// Alur: brief klien -> strategi & pilar (AI) -> kalender bulanan (AI) -> paket konten
// per post (AI) -> kirim ke review klien (link pratinjau) -> revisi diringkas AI.
// AI selalu menulis draf berlabel; status hanya diubah manusia (tim atau klien).

const kontenPath = (projectId: number | null, month?: string | null) =>
  `/projects/${projectId}/konten${month ? `?m=${month}` : ""}`;

function monthOrNull(fd: FormData, key = "month"): string | null {
  const m = str(fd, key, 7);
  return m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : null;
}

type NrtProject = { id: number; agency: string; client_name: string; revision_limit: number | null };
function nrtProject(user: SessionUser, id: number | null, back: string): NrtProject {
  const p = db()
    .prepare("SELECT p.id, p.agency, p.revision_limit, c.name AS client_name FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(id) as NrtProject | undefined;
  if (!p || !canAccess(user, p.agency)) fail("/projects", "Proyek nggak ketemu.");
  if (p.agency !== "NRT") fail(back, "Alur konten khusus proyek Studio Narta.");
  return p;
}

export async function saveStrategy(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const back = kontenPath(id);
  const p = nrtProject(user, id, back);
  const brief = str(fd, "brief", 8000);
  if (!brief) fail(back, "Brief klien belum diisi.");
  db()
    .prepare(
      `INSERT INTO content_strategies (project_id, brief, audience, tone, pillars, guardrails, open_questions, ai_generated, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))
       ON CONFLICT(project_id) DO UPDATE SET brief=excluded.brief, audience=excluded.audience, tone=excluded.tone,
         pillars=excluded.pillars, guardrails=excluded.guardrails, open_questions=excluded.open_questions,
         updated_at=excluded.updated_at`,
    )
    .run(p.id, brief, str(fd, "audience", 1000), str(fd, "tone", 500), JSON.stringify(pillarsFromForm(fd)), str(fd, "guardrails", 2000), str(fd, "open_questions", 2000));
  redirect(`${back}?ok=Strategi%20tersimpan`);
}

export async function updateContent(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  const status = str(fd, "status", 30);
  const seen = str(fd, "status_seen", 30);
  if (!id || !isKey(CONTENT_STATUSES, status) || !canTouch(db(), user, "content", id)) return;
  const tags = str(fd, "hashtags", 2000);
  const r = saveContentEdit(db(), {
    id,
    // Form lama tanpa status_seen: anggap status yang dipilih adalah yang terlihat.
    seenStatus: seen ?? status,
    status,
    caption: str(fd, "caption", 5000),
    publishDate: dateOrNull(fd, "publish_date"),
    hook: str(fd, "hook", 500),
    script: str(fd, "script", 5000),
    hashtags: tags ? normalizeHashtags(tags.split(/[\s,]+/)).join(" ") || null : null,
    cta: str(fd, "cta", 300),
    shotList: str(fd, "shot_list", 3000),
    revisionTodo: str(fd, "revision_todo", 3000),
  });
  if (r.found && r.conflict) {
    const c = db().prepare("SELECT project_id, publish_date FROM content_items WHERE id=?").get(id) as { project_id: number; publish_date: string };
    const label = isKey(CONTENT_STATUSES, r.status) ? CONTENT_STATUSES[r.status] : r.status;
    fail(
      `${kontenPath(c.project_id, c.publish_date.slice(0, 7))}&open=${id}#c${id}`,
      `Tersimpan, tapi status nggak diubah karena udah jadi "${label}".`,
    );
  }
  revalidatePath("/", "layout");
}

export async function deleteContent(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  if (canTouch(db(), user, "content", id)) db().prepare("DELETE FROM content_items WHERE id=?").run(id);
  revalidatePath("/", "layout");
}

/** Kirim semua draf (dan yang sudah direvisi) bulan itu ke review klien. */
export async function submitForReview(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const month = monthOrNull(fd);
  const back = kontenPath(id, month);
  if (!month) fail(back, "Pilih bulan.");
  const p = nrtProject(user, id, back);
  const n = db()
    .prepare("UPDATE content_items SET status='review_klien' WHERE project_id=? AND substr(publish_date,1,7)=? AND status IN ('draf','revisi')")
    .run(p.id, month).changes;
  redirect(`${back}&ok=${encodeURIComponent(`${n} konten dikirim ke review klien.`)}`);
}

export async function createReviewLink(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const month = monthOrNull(fd);
  const back = kontenPath(id, month);
  if (!month) fail(back, "Pilih bulan.");
  const p = nrtProject(user, id, back);
  const expires = new Date(Date.now() + REVIEW_LINK_DAYS * 86_400_000).toISOString();
  db()
    .prepare("INSERT INTO review_links (project_id, month, token, created_by, expires_at) VALUES (?, ?, ?, ?, ?)")
    .run(p.id, month, newReviewToken(), user.id, expires);
  redirect(`${back}&ok=${encodeURIComponent(`Link preview jadi, aktif ${REVIEW_LINK_DAYS} hari.`)}#approval`);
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

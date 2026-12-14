"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { db, createProject } from "@/lib/db";
import { requireUser, startSession, endSession, type SessionUser } from "@/lib/auth";
import { DUMMY_HASH, verifyPassword } from "@/lib/password";
import { FailLimiter } from "@/lib/ratelimit";
import { canAccess, canTouch } from "@/lib/access";
import { deleteProject, mayDeleteProject } from "@/lib/projectDelete";
import { objectStore, StoreError } from "@/lib/storage";
import {
  AiError, planTasks, planContent, draftReport, planStrategy, contentPackage, summarizeRevisions,
} from "@/lib/ai";
import { cleanPillars, newReviewToken, normalizeHashtags, parsePillars, pillarsFromForm, saveContentEdit, toLines } from "@/lib/content";
import {
  AGENCIES,
  CONTENT_STATUSES,
  LEAD_STATUSES,
  PROJECT_KINDS,
  PROJECT_STATUSES,
  REVIEW_LINK_DAYS,
  TASK_STATUSES,
  isKey,
} from "@/lib/config";
import { addDays, dateInMonth, intOrNull, isIsoDate, str, todayWIB } from "@/lib/util";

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
function aiMessage(e: unknown): string {
  if (e instanceof AiError) return e.message;
  console.error(e);
  return "Terjadi kesalahan saat memanggil AI.";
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
  if (!name) fail("/leads", "Nama klien wajib diisi.");
  const agency = str(fd, "agency", 3);
  const info = db()
    .prepare("INSERT INTO leads (agency, client_name, phone, summary, owner_id) VALUES (?, ?, ?, ?, ?)")
    .run(isKey(AGENCIES, agency) ? agency : null, name, str(fd, "phone", 50), str(fd, "summary"), user.id);
  redirect(`/leads/${info.lastInsertRowid}`);
}

export async function updateLead(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  if (!id || !canTouch(db(), user, "lead", id)) fail("/leads", "Lead tidak ditemukan.");
  const back = `/leads/${id}`;
  const name = str(fd, "client_name", 200);
  if (!name) fail(back, "Nama klien wajib diisi.");
  const agency = str(fd, "agency", 3);
  const status = str(fd, "status", 30);
  if (!isKey(LEAD_STATUSES, status)) fail(back, "Status tidak valid.");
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
  if (!lead || !canAccess(user, lead.agency as string | null, true)) fail("/leads", "Lead tidak ditemukan.");
  const back = `/leads/${id}`;
  if (lead.project_id) redirect(`/projects/${lead.project_id}`);
  if (!isKey(AGENCIES, lead.agency)) fail(back, "Pilih agency (NRT/WPB) dulu sebelum dijadikan proyek.");
  if (!canAccess(user, lead.agency)) fail(back, "Lead ini milik divisi lain; proyeknya dibuat oleh divisi tersebut.");
  if (!isKey(PROJECT_KINDS, kind)) fail(back, "Pilih jenis proyek.");
  const agency = lead.agency;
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
  if (!canAccess(user, agency)) fail("/projects", "Anda hanya bisa membuat proyek untuk divisi Anda.");
  const conn = db();
  const p = conn.transaction(() => {
    const existing = conn.prepare("SELECT id FROM clients WHERE name = ? COLLATE NOCASE").get(clientName) as
      | { id: number }
      | undefined;
    const clientId = existing?.id ?? Number(conn.prepare("INSERT INTO clients (name) VALUES (?)").run(clientName).lastInsertRowid);
    return createProject(conn, {
      agency,
      clientId,
      title,
      kind,
      scope: str(fd, "scope"),
      startDate: dateOrNull(fd, "start_date"),
      dueDate: dateOrNull(fd, "due_date"),
    });
  })();
  redirect(`/projects/${p.id}`);
}

export async function updateProject(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  if (!canTouch(db(), user, "project", id)) fail("/projects", "Proyek tidak ditemukan.");
  const back = `/projects/${id}`;
  const status = str(fd, "status", 30);
  if (!id || !isKey(PROJECT_STATUSES, status)) fail(back, "Data tidak valid.");
  const dp = fd.get("dp_received") === "on" ? 1 : 0;
  // Aturan bisnis yang diusulkan (belum dikonfirmasi client): proyek tidak boleh "berjalan" sebelum DP diterima.
  if (status === "berjalan" && !dp && fd.get("override_dp") !== "on")
    fail(back, "DP belum ditandai diterima. Centang 'lanjut tanpa DP' jika memang disetujui.");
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
  if (!canTouch(conn, user, "project", id)) fail("/projects", "Proyek tidak ditemukan.");
  const back = `/projects/${id}`;
  if (!mayDeleteProject(user)) fail(back, "Hanya admin yang bisa menghapus proyek.");
  let r;
  try {
    r = await deleteProject(conn, objectStore(), id!, fd.get("confirm_code"));
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[hapus proyek]", e);
    fail(back, "Penyimpanan berkas sedang tidak bisa dihubungi, jadi sebagian berkas belum terhapus. Link klien sudah dicabut. Coba hapus lagi sebentar lagi.");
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
  if (!projectId || !canTouch(db(), user, "project", projectId)) fail("/projects", "Proyek tidak ditemukan.");
  const title = str(fd, "title", 300);
  if (!title) fail(`/projects/${projectId}`, "Judul tugas wajib diisi.");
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

export async function deleteTask(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  if (canTouch(db(), user, "task", id)) db().prepare("DELETE FROM tasks WHERE id=?").run(id);
  revalidatePath("/", "layout");
}

export async function aiPlanTasks(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const back = `/projects/${id}`;
  const p = db().prepare("SELECT * FROM projects WHERE id=?").get(id) as
    | { id: number; agency: string; kind: string; title: string; scope: string | null; start_date: string | null; due_date: string | null }
    | undefined;
  if (!p || !canAccess(user, p.agency)) fail("/projects", "Proyek tidak ditemukan.");
  if (!p.scope || p.scope.length < 20) fail(back, "Isi scope proyek dulu (minimal 20 karakter) agar AI punya bahan.");
  let plan;
  try {
    plan = await planTasks(
      { agency: p.agency, kind: p.kind, title: p.title, scope: p.scope, startDate: p.start_date, dueDate: p.due_date },
      user.id,
    );
  } catch (e) {
    fail(back, aiMessage(e));
  }
  const start = p.start_date ?? todayWIB();
  const ins = db().prepare("INSERT INTO tasks (project_id, title, due_date, ai_generated) VALUES (?, ?, ?, 1)");
  db().transaction(() => {
    for (const t of plan.tasks.slice(0, 30)) ins.run(p.id, t.title.slice(0, 300), addDays(start, Math.max(0, t.offset_days)));
  })();
  redirect(`${back}?ok=${encodeURIComponent(`${plan.tasks.length} tugas draf dari AI ditambahkan. Hapus/ubah yang tidak sesuai.`)}`);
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
  if (!p || !canAccess(user, p.agency)) fail("/projects", "Proyek tidak ditemukan.");
  if (p.agency !== "NRT") fail(back, "Alur konten hanya untuk proyek Studio Narta.");
  return p;
}

type StrategyRow = { brief: string; audience: string | null; tone: string | null; pillars: string; guardrails: string | null };
function strategyOf(projectId: number) {
  const r = db()
    .prepare("SELECT brief, audience, tone, pillars, guardrails FROM content_strategies WHERE project_id=?")
    .get(projectId) as StrategyRow | undefined;
  return r ? { ...r, pillars: parsePillars(r.pillars) } : null;
}

export async function aiPlanStrategy(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const back = kontenPath(id);
  const brief = str(fd, "brief", 8000);
  if (!brief || brief.length < 30) fail(back, "Isi brief klien dulu (minimal 30 karakter): brand, produk, audiens, tujuan.");
  const p = nrtProject(user, id, back);
  const past = db()
    .prepare("SELECT idea FROM content_items WHERE project_id=? ORDER BY publish_date DESC LIMIT 40")
    .pluck()
    .all(p.id) as string[];
  let s;
  try {
    s = await planStrategy({ clientName: p.client_name, brief, pastContent: past }, user.id);
  } catch (e) {
    fail(back, aiMessage(e));
  }
  db()
    .prepare(
      `INSERT INTO content_strategies (project_id, brief, audience, tone, pillars, guardrails, open_questions, ai_generated, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))
       ON CONFLICT(project_id) DO UPDATE SET brief=excluded.brief, audience=excluded.audience, tone=excluded.tone,
         pillars=excluded.pillars, guardrails=excluded.guardrails, open_questions=excluded.open_questions,
         ai_generated=1, updated_at=excluded.updated_at`,
    )
    .run(p.id, brief, s.audience, s.tone, JSON.stringify(cleanPillars(s.pillars)), toLines(s.guardrails), toLines(s.open_questions));
  redirect(`${back}?ok=${encodeURIComponent("Draf strategi dari AI tersimpan. Periksa pilar dan porsinya sebelum membuat kalender.")}`);
}

export async function saveStrategy(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const back = kontenPath(id);
  const p = nrtProject(user, id, back);
  const brief = str(fd, "brief", 8000);
  if (!brief) fail(back, "Brief klien wajib diisi.");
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

export async function aiPlanContent(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const month = monthOrNull(fd);
  const back = kontenPath(id, month);
  const count = Math.min(Math.max(intOrNull(fd, "count") ?? 12, 1), 31);
  const brief = str(fd, "brief", 4000);
  if (!month) fail(back, "Pilih bulan.");
  if (!brief) fail(back, "Isi arah konten bulan ini.");
  const p = nrtProject(user, id, back);
  const history = db()
    .prepare("SELECT idea FROM content_items WHERE project_id=? ORDER BY publish_date DESC LIMIT 40")
    .pluck()
    .all(p.id) as string[];
  const st = strategyOf(p.id);
  let plan;
  try {
    plan = await planContent(
      { clientName: p.client_name, brief, month, count, history, strategy: st && st.pillars.length ? st : null },
      user.id,
    );
  } catch (e) {
    fail(back, aiMessage(e));
  }
  const ins = db().prepare(
    "INSERT INTO content_items (project_id, publish_date, platform, pillar, idea, caption, status, ai_generated) VALUES (?, ?, ?, ?, ?, ?, 'draf', 1)",
  );
  db().transaction(() => {
    for (const it of plan.items.slice(0, count))
      ins.run(p.id, dateInMonth(month, it.day), it.platform, it.pillar.slice(0, 60), it.idea.slice(0, 500), it.caption.slice(0, 5000));
  })();
  redirect(`${back}&ok=${encodeURIComponent("Draf kalender konten dibuat. Lengkapi paket konten lalu kirim ke klien.")}`);
}

export async function aiContentPackage(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  const c = db()
    .prepare(
      `SELECT ci.id, ci.project_id, ci.publish_date, ci.platform, ci.pillar, ci.idea, ci.caption, c.name AS client_name, p.agency
       FROM content_items ci JOIN projects p ON p.id=ci.project_id JOIN clients c ON c.id=p.client_id WHERE ci.id=?`,
    )
    .get(id) as
    | { id: number; project_id: number; publish_date: string; platform: string; pillar: string | null; idea: string; caption: string | null; client_name: string; agency: string }
    | undefined;
  if (!c || !canAccess(user, c.agency)) fail("/projects", "Konten tidak ditemukan.");
  const back = kontenPath(c.project_id, c.publish_date.slice(0, 7));
  let pkg;
  try {
    pkg = await contentPackage(
      { clientName: c.client_name, platform: c.platform, pillar: c.pillar, idea: c.idea, caption: c.caption, strategy: strategyOf(c.project_id) },
      user.id,
    );
  } catch (e) {
    fail(back, aiMessage(e));
  }
  const alts = pkg.caption_variants.map((x) => x.trim()).filter(Boolean).slice(0, 5);
  db()
    .prepare(
      `UPDATE content_items SET caption_alts=?, hashtags=?, cta=?, hook=?, script=?, shot_list=?, package_ai=1,
         caption=COALESCE(NULLIF(caption,''), ?) WHERE id=?`,
    )
    .run(
      JSON.stringify(alts),
      normalizeHashtags(pkg.hashtags).join(" ") || null,
      pkg.cta.slice(0, 300) || null,
      pkg.hook?.slice(0, 500) || null,
      pkg.script?.slice(0, 5000) || null,
      toLines(pkg.shot_list),
      alts[0] ?? null,
      c.id,
    );
  redirect(`${back}&open=${c.id}&ok=${encodeURIComponent("Paket konten dari AI ditambahkan. Pilih caption dan sunting sebelum dikirim.")}#c${c.id}`);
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
      `Suntingan tersimpan, tetapi status tidak diubah: status sudah menjadi "${label}" (mis. keputusan klien) sejak halaman dibuka.`,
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
  redirect(`${back}&ok=${encodeURIComponent(`Link pratinjau dibuat, berlaku ${REVIEW_LINK_DAYS} hari. Salin dan kirim ke klien.`)}#approval`);
}

export async function revokeReviewLink(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  if (canTouch(db(), user, "review_link", id)) db().prepare("UPDATE review_links SET revoked=1 WHERE id=?").run(id);
  revalidatePath("/", "layout");
}

export async function aiSummarizeRevisions(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const month = monthOrNull(fd);
  const back = kontenPath(id, month);
  if (!month) fail(back, "Pilih bulan.");
  const p = nrtProject(user, id, back);
  const conn = db();
  const items = conn
    .prepare("SELECT id, idea, caption FROM content_items WHERE project_id=? AND substr(publish_date,1,7)=? AND status='revisi'")
    .all(p.id, month) as { id: number; idea: string; caption: string | null }[];
  if (!items.length) fail(back, "Tidak ada konten berstatus revisi bulan ini.");
  // Hanya komentar sejak keputusan terakhir yang relevan; cukup ambil yang terbaru per konten.
  const fbStmt = conn.prepare("SELECT body FROM content_feedback WHERE content_id=? AND kind='revisi' AND body IS NOT NULL ORDER BY id DESC LIMIT 3");
  const input = items.map((it) => ({ ...it, comments: (fbStmt.pluck().all(it.id) as string[]).reverse() }));
  let r;
  try {
    r = await summarizeRevisions({ clientName: p.client_name, items: input }, user.id);
  } catch (e) {
    fail(back, aiMessage(e));
  }
  const valid = new Set(items.map((i) => i.id));
  const upd = conn.prepare("UPDATE content_items SET revision_todo=? WHERE id=?");
  let n = 0;
  conn.transaction(() => {
    for (const it of r.items) {
      if (!valid.has(it.content_id)) continue; // abaikan id yang tidak diminta
      const lines = [...it.fixes, ...it.unclear.map((u) => `Tanyakan ke klien: ${u}`)];
      upd.run(toLines(lines), it.content_id);
      n++;
    }
  })();
  redirect(`${back}&ok=${encodeURIComponent(`Daftar perbaikan dari AI dibuat untuk ${n} konten. Cek sebelum dikerjakan.`)}`);
}

// ---------- Laporan ----------
export async function aiDraftReport(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const back = `/projects/${id}`;
  const period = str(fd, "period", 7);
  if (!period || !/^\d{4}-\d{2}$/.test(period)) fail(back, "Pilih periode.");
  const conn = db();
  const p = conn
    .prepare("SELECT p.*, c.name AS client_name FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(id) as { id: number; code: string; agency: string; title: string; client_name: string } | undefined;
  if (!p || !canAccess(user, p.agency)) fail("/projects", "Proyek tidak ditemukan.");
  const tasks = conn
    .prepare("SELECT title, status, due_date FROM tasks WHERE project_id=? AND (due_date IS NULL OR substr(due_date,1,7)=?)")
    .all(p.id, period) as { title: string; status: string }[];
  const content = conn
    .prepare("SELECT publish_date, platform, idea, status FROM content_items WHERE project_id=? AND substr(publish_date,1,7)=? ORDER BY publish_date")
    .all(p.id, period) as { publish_date: string; platform: string; idea: string; status: string }[];
  let r;
  try {
    r = await draftReport(
      {
        code: p.code,
        title: p.title,
        clientName: p.client_name,
        period,
        doneTasks: tasks.filter((t) => t.status === "selesai").map((t) => t.title),
        openTasks: tasks.filter((t) => t.status !== "selesai").map((t) => t.title),
        content: content.map((c) => `${c.publish_date} ${c.platform} [${c.status}] ${c.idea}`),
      },
      user.id,
    );
  } catch (e) {
    fail(back, aiMessage(e));
  }
  conn
    .prepare("INSERT INTO reports (project_id, period, body) VALUES (?, ?, ?) ON CONFLICT(project_id, period) DO UPDATE SET body=excluded.body, created_at=datetime('now')")
    .run(p.id, period, r.body);
  redirect(`${back}?ok=${encodeURIComponent("Draf laporan dibuat. Sunting sebelum dikirim.")}#laporan`);
}

export async function saveReport(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  const body = str(fd, "body", 20000);
  if (id && body && canTouch(db(), user, "report", id)) db().prepare("UPDATE reports SET body=? WHERE id=?").run(body, id);
  revalidatePath("/", "layout");
}

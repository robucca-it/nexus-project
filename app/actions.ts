"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, createProject } from "@/lib/db";
import { requireUser, startSession, endSession } from "@/lib/auth";
import { verifyPassword } from "@/lib/password";
import { AiError, extractLead, planTasks, planContent, draftReport } from "@/lib/ai";
import {
  AGENCIES,
  CONTENT_STATUSES,
  LEAD_STATUSES,
  PROJECT_KINDS,
  PROJECT_STATUSES,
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
function aiMessage(e: unknown): string {
  if (e instanceof AiError) return e.message;
  console.error(e);
  return "Terjadi kesalahan saat memanggil AI.";
}

// ---------- Auth ----------
export async function login(fd: FormData) {
  const email = str(fd, "email", 200) ?? "";
  const password = (fd.get("password") as string | null) ?? "";
  const row = db().prepare("SELECT id, password_hash FROM users WHERE email = ?").get(email) as
    | { id: number; password_hash: string }
    | undefined;
  // Pesan sama untuk email salah dan password salah (tidak membocorkan akun mana yang ada).
  if (!row || !verifyPassword(password, row.password_hash)) fail("/login", "Email atau password salah.");
  await startSession(row.id);
  redirect("/");
}

export async function logout() {
  await endSession();
  redirect("/login");
}

// ---------- Lead ----------
export async function createLeadFromChat(fd: FormData) {
  const user = await requireUser();
  const raw = str(fd, "raw", 20000);
  if (!raw || raw.length < 20) fail("/leads", "Tempel isi chat WhatsApp (minimal 20 karakter).");
  let lead;
  try {
    lead = await extractLead(raw, user.id);
  } catch (e) {
    fail("/leads", aiMessage(e));
  }
  const info = db()
    .prepare(
      `INSERT INTO leads (agency, client_name, contact_name, phone, city, summary, services, budget_text,
         deadline_text, missing_info, raw_text, owner_id, ai_extracted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    )
    .run(
      lead.agency === "tidak_jelas" ? null : lead.agency,
      lead.client_name.slice(0, 200),
      lead.contact_name,
      lead.phone,
      lead.city,
      lead.summary,
      lead.services.join(", "),
      lead.budget_text,
      lead.deadline_text,
      lead.missing_info.join("\n"),
      raw,
      user.id,
    );
  redirect(`/leads/${info.lastInsertRowid}?ok=${encodeURIComponent("Lead dibuat oleh AI. Periksa dan koreksi sebelum dipakai.")}`);
}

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
  await requireUser();
  const id = intOrNull(fd, "id");
  if (!id) fail("/leads", "Lead tidak ditemukan.");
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
  await requireUser();
  const id = intOrNull(fd, "id");
  const kind = str(fd, "kind", 20);
  const conn = db();
  const lead = conn.prepare("SELECT * FROM leads WHERE id = ?").get(id) as Record<string, string | number | null> | undefined;
  if (!lead) fail("/leads", "Lead tidak ditemukan.");
  const back = `/leads/${id}`;
  if (lead.project_id) redirect(`/projects/${lead.project_id}`);
  if (!isKey(AGENCIES, lead.agency)) fail(back, "Pilih agency (NRT/WPB) dulu sebelum dijadikan proyek.");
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
  await requireUser();
  const agency = str(fd, "agency", 3);
  const kind = str(fd, "kind", 20);
  const title = str(fd, "title", 200);
  const clientName = str(fd, "client_name", 200);
  if (!isKey(AGENCIES, agency) || !isKey(PROJECT_KINDS, kind) || !title || !clientName)
    fail("/projects", "Agency, jenis, judul, dan nama klien wajib diisi.");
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
  await requireUser();
  const id = intOrNull(fd, "id");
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

// ---------- Tugas ----------
export async function addTask(fd: FormData) {
  await requireUser();
  const projectId = intOrNull(fd, "project_id");
  const title = str(fd, "title", 300);
  if (!projectId || !title) fail(`/projects/${projectId}`, "Judul tugas wajib diisi.");
  db()
    .prepare("INSERT INTO tasks (project_id, title, assignee_id, due_date) VALUES (?, ?, ?, ?)")
    .run(projectId, title, intOrNull(fd, "assignee_id"), dateOrNull(fd, "due_date"));
  revalidatePath(`/projects/${projectId}`);
}

export async function updateTask(fd: FormData) {
  await requireUser();
  const id = intOrNull(fd, "id");
  const status = str(fd, "status", 30);
  if (!id || !isKey(TASK_STATUSES, status)) return;
  db()
    .prepare("UPDATE tasks SET status=?, assignee_id=?, due_date=? WHERE id=?")
    .run(status, intOrNull(fd, "assignee_id"), dateOrNull(fd, "due_date"), id);
  revalidatePath("/", "layout");
}

export async function deleteTask(fd: FormData) {
  await requireUser();
  const id = intOrNull(fd, "id");
  if (id) db().prepare("DELETE FROM tasks WHERE id=?").run(id);
  revalidatePath("/", "layout");
}

export async function aiPlanTasks(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const back = `/projects/${id}`;
  const p = db().prepare("SELECT * FROM projects WHERE id=?").get(id) as
    | { id: number; agency: string; kind: string; title: string; scope: string | null; start_date: string | null; due_date: string | null }
    | undefined;
  if (!p) fail("/projects", "Proyek tidak ditemukan.");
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
export async function aiPlanContent(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const back = `/projects/${id}`;
  const month = str(fd, "month", 7);
  const count = Math.min(Math.max(intOrNull(fd, "count") ?? 12, 1), 31);
  const brief = str(fd, "brief", 4000);
  if (!month || !/^\d{4}-\d{2}$/.test(month)) fail(back, "Pilih bulan.");
  if (!brief) fail(back, "Isi arah/brief konten bulan ini.");
  const p = db()
    .prepare("SELECT p.id, p.agency, c.name AS client_name FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(id) as { id: number; agency: string; client_name: string } | undefined;
  if (!p || p.agency !== "NRT") fail(back, "Rencana konten hanya untuk proyek Studio Narta.");
  const history = db()
    .prepare("SELECT idea FROM content_items WHERE project_id=? ORDER BY publish_date DESC LIMIT 40")
    .pluck()
    .all(p.id) as string[];
  let plan;
  try {
    plan = await planContent({ clientName: p.client_name, brief, month, count, history }, user.id);
  } catch (e) {
    fail(back, aiMessage(e));
  }
  const ins = db().prepare(
    "INSERT INTO content_items (project_id, publish_date, platform, pillar, idea, caption, status, ai_generated) VALUES (?, ?, ?, ?, ?, ?, 'draf', 1)",
  );
  db().transaction(() => {
    for (const it of plan.items.slice(0, count)) ins.run(p.id, dateInMonth(month, it.day), it.platform, it.pillar, it.idea, it.caption);
  })();
  redirect(`${back}?ok=${encodeURIComponent("Draf kalender konten dibuat. Wajib direview sebelum dikirim ke klien.")}#konten`);
}

export async function updateContent(fd: FormData) {
  await requireUser();
  const id = intOrNull(fd, "id");
  const status = str(fd, "status", 30);
  if (!id || !isKey(CONTENT_STATUSES, status)) return;
  const date = dateOrNull(fd, "publish_date");
  db()
    .prepare("UPDATE content_items SET status=?, caption=?, publish_date=COALESCE(?, publish_date) WHERE id=?")
    .run(status, str(fd, "caption", 5000), date, id);
  revalidatePath("/", "layout");
}

export async function deleteContent(fd: FormData) {
  await requireUser();
  const id = intOrNull(fd, "id");
  if (id) db().prepare("DELETE FROM content_items WHERE id=?").run(id);
  revalidatePath("/", "layout");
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
    .get(id) as { id: number; code: string; title: string; client_name: string } | undefined;
  if (!p) fail("/projects", "Proyek tidak ditemukan.");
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
  await requireUser();
  const id = intOrNull(fd, "id");
  const body = str(fd, "body", 20000);
  if (id && body) db().prepare("UPDATE reports SET body=? WHERE id=?").run(body, id);
  revalidatePath("/", "layout");
}

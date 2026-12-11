"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { got, must, supabase } from "@/lib/supabase/server";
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
import { addDays, dateInMonth, intOrNull, isIsoDate, str, todayWIB, uuidOrNull } from "@/lib/util";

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
  const sb = await supabase();
  const { error } = await sb.auth.signInWithPassword({ email, password });
  // Pesan sama untuk email salah dan password salah (tidak membocorkan akun mana yang ada).
  if (error) fail("/login", "Email atau password salah.");
  redirect("/");
}

export async function logout() {
  const sb = await supabase();
  await sb.auth.signOut();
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
  const sb = await supabase();
  const row = got(
    await sb
      .from("leads")
      .insert({
        agency: lead.agency === "tidak_jelas" ? null : lead.agency,
        client_name: lead.client_name.slice(0, 200),
        contact_name: lead.contact_name,
        phone: lead.phone,
        city: lead.city,
        summary: lead.summary,
        services: lead.services.join(", "),
        budget_text: lead.budget_text,
        deadline_text: lead.deadline_text,
        missing_info: lead.missing_info.join("\n"),
        raw_text: raw,
        owner_id: user.id,
        ai_extracted: true,
      })
      .select("id")
      .single(),
  );
  redirect(`/leads/${row.id}?ok=${encodeURIComponent("Lead dibuat oleh AI. Periksa dan koreksi sebelum dipakai.")}`);
}

export async function createLeadManual(fd: FormData) {
  const user = await requireUser();
  const name = str(fd, "client_name", 200);
  if (!name) fail("/leads", "Nama klien wajib diisi.");
  const agency = str(fd, "agency", 3);
  const sb = await supabase();
  const row = got(
    await sb
      .from("leads")
      .insert({
        agency: isKey(AGENCIES, agency) ? agency : null,
        client_name: name,
        phone: str(fd, "phone", 50),
        summary: str(fd, "summary"),
        owner_id: user.id,
      })
      .select("id")
      .single(),
  );
  redirect(`/leads/${row.id}`);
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
  const sb = await supabase();
  must(
    await sb
      .from("leads")
      .update({
        agency: isKey(AGENCIES, agency) ? agency : null,
        client_name: name,
        contact_name: str(fd, "contact_name", 200),
        phone: str(fd, "phone", 50),
        city: str(fd, "city", 100),
        summary: str(fd, "summary"),
        services: str(fd, "services", 500),
        budget_text: str(fd, "budget_text", 200),
        deadline_text: str(fd, "deadline_text", 200),
        missing_info: str(fd, "missing_info"),
        status,
      })
      .eq("id", id),
  );
  redirect(`${back}?ok=Tersimpan`);
}

export async function convertLead(fd: FormData) {
  await requireUser();
  const id = intOrNull(fd, "id");
  const kind = str(fd, "kind", 20);
  if (!id) fail("/leads", "Lead tidak ditemukan.");
  const back = `/leads/${id}`;
  const sb = await supabase();
  const lead = must(await sb.from("leads").select("id, agency, project_id").eq("id", id).maybeSingle());
  if (!lead) fail("/leads", "Lead tidak ditemukan.");
  if (lead.project_id) redirect(`/projects/${lead.project_id}`);
  if (!isKey(AGENCIES, lead.agency)) fail(back, "Pilih agency (NRT/WPB) dulu sebelum dijadikan proyek.");
  if (!isKey(PROJECT_KINDS, kind)) fail(back, "Pilih jenis proyek.");
  // Klien + proyek + penandaan lead dalam satu transaksi di database (fungsi convert_lead).
  const { data, error } = await sb.rpc("convert_lead", { p_lead_id: id, p_kind: kind });
  if (error) {
    console.error("[convert_lead]", error.message);
    fail(back, "Gagal membuat proyek dari lead.");
  }
  redirect(`/projects/${data}`);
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
  const sb = await supabase();
  const { data, error } = await sb.rpc("create_project_for_client", {
    p_client_name: clientName,
    p_agency: agency,
    p_title: title,
    p_kind: kind,
    p_scope: str(fd, "scope"),
    p_start_date: dateOrNull(fd, "start_date"),
    p_due_date: dateOrNull(fd, "due_date"),
  });
  if (error || !data) {
    console.error("[create_project_for_client]", error?.message);
    fail("/projects", "Gagal membuat proyek.");
  }
  redirect(`/projects/${(data as { id: number }).id}`);
}

export async function updateProject(fd: FormData) {
  await requireUser();
  const id = intOrNull(fd, "id");
  const back = `/projects/${id}`;
  const status = str(fd, "status", 30);
  if (!id || !isKey(PROJECT_STATUSES, status)) fail(back, "Data tidak valid.");
  const dp = fd.get("dp_received") === "on";
  // Aturan bisnis yang diusulkan (belum dikonfirmasi client): proyek tidak boleh "berjalan" sebelum DP diterima.
  if (status === "berjalan" && !dp && fd.get("override_dp") !== "on")
    fail(back, "DP belum ditandai diterima. Centang 'lanjut tanpa DP' jika memang disetujui.");
  const sb = await supabase();
  must(
    await sb
      .from("projects")
      .update({
        title: str(fd, "title", 200) ?? "(tanpa judul)",
        status,
        scope: str(fd, "scope"),
        dp_received: dp,
        revision_limit: intOrNull(fd, "revision_limit"),
        start_date: dateOrNull(fd, "start_date"),
        due_date: dateOrNull(fd, "due_date"),
      })
      .eq("id", id),
  );
  redirect(`${back}?ok=Tersimpan`);
}

// ---------- Tugas ----------
export async function addTask(fd: FormData) {
  await requireUser();
  const projectId = intOrNull(fd, "project_id");
  const title = str(fd, "title", 300);
  if (!projectId || !title) fail(`/projects/${projectId}`, "Judul tugas wajib diisi.");
  const sb = await supabase();
  must(
    await sb.from("tasks").insert({
      project_id: projectId,
      title,
      assignee_id: uuidOrNull(fd, "assignee_id"),
      due_date: dateOrNull(fd, "due_date"),
    }),
  );
  revalidatePath(`/projects/${projectId}`);
}

export async function updateTask(fd: FormData) {
  await requireUser();
  const id = intOrNull(fd, "id");
  const status = str(fd, "status", 30);
  if (!id || !isKey(TASK_STATUSES, status)) return;
  const sb = await supabase();
  must(
    await sb
      .from("tasks")
      .update({ status, assignee_id: uuidOrNull(fd, "assignee_id"), due_date: dateOrNull(fd, "due_date") })
      .eq("id", id),
  );
  revalidatePath("/", "layout");
}

export async function deleteTask(fd: FormData) {
  await requireUser();
  const id = intOrNull(fd, "id");
  if (id) must(await (await supabase()).from("tasks").delete().eq("id", id));
  revalidatePath("/", "layout");
}

export async function aiPlanTasks(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const back = `/projects/${id}`;
  if (!id) fail("/projects", "Proyek tidak ditemukan.");
  const sb = await supabase();
  const p = must(await sb.from("projects").select("id, agency, kind, title, scope, start_date, due_date").eq("id", id).maybeSingle());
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
  must(
    await sb.from("tasks").insert(
      plan.tasks.slice(0, 30).map((t) => ({
        project_id: p.id,
        title: t.title.slice(0, 300),
        due_date: addDays(start, Math.max(0, t.offset_days)),
        ai_generated: true,
      })),
    ),
  );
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
  if (!id) fail("/projects", "Proyek tidak ditemukan.");
  if (!month || !/^\d{4}-\d{2}$/.test(month)) fail(back, "Pilih bulan.");
  if (!brief) fail(back, "Isi arah/brief konten bulan ini.");
  const sb = await supabase();
  const p = must(await sb.from("project_overview").select("id, agency, client").eq("id", id).maybeSingle());
  if (!p || p.agency !== "NRT") fail(back, "Rencana konten hanya untuk proyek Studio Narta.");
  const history = got(
    await sb.from("content_items").select("idea").eq("project_id", p.id).order("publish_date", { ascending: false }).limit(40),
  ).map((r) => r.idea as string);
  let plan;
  try {
    plan = await planContent({ clientName: p.client, brief, month, count, history }, user.id);
  } catch (e) {
    fail(back, aiMessage(e));
  }
  must(
    await sb.from("content_items").insert(
      plan.items.slice(0, count).map((it) => ({
        project_id: p.id,
        publish_date: dateInMonth(month, it.day),
        platform: it.platform,
        pillar: it.pillar,
        idea: it.idea,
        caption: it.caption,
        status: "draf",
        ai_generated: true,
      })),
    ),
  );
  redirect(`${back}?ok=${encodeURIComponent("Draf kalender konten dibuat. Wajib direview sebelum dikirim ke klien.")}#konten`);
}

export async function updateContent(fd: FormData) {
  await requireUser();
  const id = intOrNull(fd, "id");
  const status = str(fd, "status", 30);
  if (!id || !isKey(CONTENT_STATUSES, status)) return;
  const date = dateOrNull(fd, "publish_date");
  const patch: Record<string, unknown> = { status, caption: str(fd, "caption", 5000) };
  if (date) patch.publish_date = date;
  must(await (await supabase()).from("content_items").update(patch).eq("id", id));
  revalidatePath("/", "layout");
}

export async function deleteContent(fd: FormData) {
  await requireUser();
  const id = intOrNull(fd, "id");
  if (id) must(await (await supabase()).from("content_items").delete().eq("id", id));
  revalidatePath("/", "layout");
}

// ---------- Laporan ----------
export async function aiDraftReport(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const back = `/projects/${id}`;
  const period = str(fd, "period", 7);
  if (!id) fail("/projects", "Proyek tidak ditemukan.");
  if (!period || !/^\d{4}-\d{2}$/.test(period)) fail(back, "Pilih periode.");
  const sb = await supabase();
  const p = must(await sb.from("project_overview").select("id, code, title, client").eq("id", id).maybeSingle());
  if (!p) fail("/projects", "Proyek tidak ditemukan.");
  const from = `${period}-01`;
  const to = dateInMonth(period, 31);
  const tasks = got(
    await sb.from("tasks").select("title, status, due_date").eq("project_id", p.id).or(`due_date.is.null,and(due_date.gte.${from},due_date.lte.${to})`),
  );
  const content = got(
    await sb
      .from("content_items")
      .select("publish_date, platform, idea, status")
      .eq("project_id", p.id)
      .gte("publish_date", from)
      .lte("publish_date", to)
      .order("publish_date"),
  );
  let r;
  try {
    r = await draftReport(
      {
        code: p.code,
        title: p.title,
        clientName: p.client,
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
  must(
    await sb
      .from("reports")
      .upsert({ project_id: p.id, period, body: r.body, created_at: new Date().toISOString() }, { onConflict: "project_id,period" }),
  );
  redirect(`${back}?ok=${encodeURIComponent("Draf laporan dibuat. Sunting sebelum dikirim.")}#laporan`);
}

export async function saveReport(fd: FormData) {
  await requireUser();
  const id = intOrNull(fd, "id");
  const body = str(fd, "body", 20000);
  if (id && body) must(await (await supabase()).from("reports").update({ body }).eq("id", id));
  revalidatePath("/", "layout");
}

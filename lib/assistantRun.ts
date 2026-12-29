import "server-only";
// Menjalankan kartu draf dari Asisten (lihat lib/assistantActions.ts). Logikanya sama dengan
// tombol AI lama di tiap halaman: memanggil fungsi AI di lib/ai.ts lalu menyimpan hasilnya
// sebagai draf berlabel AI. Status, angka, dan keputusan tetap diisi manusia.
import { getKurs, rp } from "./money.ts";
import type { DB } from "./db.ts";
import { m, plural } from "./i18n.ts";
import {
  AiError, contentPackage, draftConcepts, draftDeck, draftPurchaseList, draftRabStructure, draftReport, planContent, planStrategy, planTasks,
  summarizeRevisions,
} from "./ai.ts";
import { checkAction, claimAction, finishAction, getAction, type ActionRow } from "./assistantActions.ts";
import { hideCodes } from "./projectNames.ts";
import { projectContext } from "./assistant.ts";
import { brandContext } from "./brands.ts";
import { insertPurchaseDraft, insertRabDraft } from "./budget.ts";
import { AI_HASHTAGS, cleanPillars, crossPlatform, normalizeHashtags, parsePillars, toLines } from "./content.ts";
import { attachmentsFor } from "./files.ts";
import { bestPosts, bestText, clientAccounts, insertNumbers, performanceBlock, socialMonth, strayNumbers } from "./socialInsight.ts";
import { insertDeckDraft } from "./decks.ts";
import { insertConcepts } from "./moodboard.ts";
import { addDays, dateInMonth, todayWIB } from "./util.ts";
import { createJob, defaultModel, fitRatio } from "./media.ts";
import { mediaProvider } from "./mediaProvider.ts";
import { objectStore, StoreError } from "./storage.ts";
import type { Agency } from "./config.ts";

type Who = { id: number; agency: Agency | "ALL"; role?: "admin" | "staff" };
type Done = { ok: true; message: string; href: string } | { ok: false; error: string };

type Proj = { id: number; code: string; agency: string; kind: string; title: string; scope: string | null; start_date: string | null; due_date: string | null; client_id: number; client: string; brand_id: number | null };

function strategyOf(conn: DB, projectId: number) {
  const r = conn.prepare("SELECT brief, audience, tone, pillars, guardrails FROM content_strategies WHERE project_id=?").get(projectId) as
    { brief: string; audience: string | null; tone: string | null; pillars: string; guardrails: string | null } | undefined;
  return r ? { ...r, pillars: parsePillars(r.pillars) } : null;
}

async function execute(conn: DB, u: Who, a: ActionRow): Promise<Done> {
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.kind, p.title, p.scope, p.start_date, p.due_date, p.brand_id, p.client_id, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(a.project_id) as Proj;
  const base = `/projects/${p.id}`;
  const i = a.input;
  // Kartu resmi brand proyek ini, untuk draf yang isinya bergantung pada brand (null = tanpa brand).
  const brand = p.brand_id ? (brandContext(conn, { id: u.id, agency: u.agency, role: u.role ?? "staff" }, p.brand_id)?.text ?? null) : null;
  switch (a.kind) {
    case "tugas": {
      const plan = await planTasks({ agency: p.agency, kind: p.kind, title: p.title, scope: p.scope, startDate: p.start_date, dueDate: p.due_date }, u.id);
      const start = p.start_date ?? todayWIB();
      const ins = conn.prepare("INSERT INTO tasks (project_id, title, due_date, ai_generated) VALUES (?, ?, ?, 1)");
      const list = plan.tasks.slice(0, 30);
      conn.transaction(() => {
        for (const t of list) ins.run(p.id, t.title.slice(0, 300), addDays(start, Math.max(0, t.offset_days)));
      })();
      return { ok: true, message: m(`${list.length} draf tugas ditambahkan. Hapus yang tidak sesuai.`, `${list.length} ${plural(list.length, "draft task")} added. Delete any that do not apply.`), href: base };
    }
    case "laporan": {
      const period = i.periode!;
      const tasks = conn.prepare("SELECT title, status FROM tasks WHERE project_id=? AND (due_date IS NULL OR substr(due_date,1,7)=?)").all(p.id, period) as { title: string; status: string }[];
      const content = conn
        .prepare("SELECT publish_date, platform, idea, status FROM content_items WHERE project_id=? AND substr(publish_date,1,7)=? ORDER BY publish_date")
        .all(p.id, period) as { publish_date: string; platform: string; idea: string; status: string }[];
      const month = p.agency === "NRT" ? socialMonth(conn, clientAccounts(conn, u, p.client_id), period) : null;
      const data = {
        title: p.title, clientName: p.client, period,
        doneTasks: tasks.filter((t) => t.status === "selesai").map((t) => t.title),
        openTasks: tasks.filter((t) => t.status !== "selesai").map((t) => t.title),
        content: content.map((c) => `${c.publish_date} ${c.platform} [${c.status}] ${c.idea}`),
        performance: month && performanceBlock(month),
      };
      const r = await draftReport(data, u.id);
      const stray = strayNumbers(r.body, JSON.stringify(data));
      const body = data.performance ? insertNumbers(r.body, data.performance) : r.body;
      conn
        .prepare("INSERT INTO reports (project_id, period, body) VALUES (?, ?, ?) ON CONFLICT(project_id, period) DO UPDATE SET body=excluded.body, created_at=datetime('now')")
        .run(p.id, period, body);
      return { ok: true, message: stray.length
        ? m(`Draf laporan ${period} selesai. Periksa angka yang tidak ada di data: ${stray.join("; ")}.`, `Draft report for ${period} is ready. Check these figures, which are not in the data: ${stray.join("; ")}.`)
        : m(`Draf laporan ${period} selesai. Tinjau sebelum dikirim.`, `Draft report for ${period} is ready. Review it before sending.`), href: `${base}#laporan` };
    }
    case "strategi_konten": {
      const past = conn.prepare("SELECT idea FROM content_items WHERE project_id=? ORDER BY publish_date DESC LIMIT 40").pluck().all(p.id) as string[];
      const s = await planStrategy({ clientName: p.client, brief: i.brief!, pastContent: past, brand }, u.id);
      conn
        .prepare(
          `INSERT INTO content_strategies (project_id, brief, audience, tone, pillars, guardrails, open_questions, ai_generated, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))
           ON CONFLICT(project_id) DO UPDATE SET brief=excluded.brief, audience=excluded.audience, tone=excluded.tone,
             pillars=excluded.pillars, guardrails=excluded.guardrails, open_questions=excluded.open_questions,
             ai_generated=1, updated_at=excluded.updated_at`,
        )
        .run(p.id, i.brief!, s.audience, s.tone, JSON.stringify(cleanPillars(s.pillars)), toLines(s.guardrails), toLines(s.open_questions));
      return { ok: true, message: m("Draf strategi tersimpan. Periksa pilar dan porsinya.", "Draft strategy saved. Check the pillars and their shares."), href: `${base}/konten` };
    }
    case "rencana_konten": {
      const month = i.bulan!;
      const count = i.jumlah ?? 12;
      const history = conn.prepare("SELECT idea FROM content_items WHERE project_id=? ORDER BY publish_date DESC LIMIT 40").pluck().all(p.id) as string[];
      const st = strategyOf(conn, p.id);
      const plan = await planContent({ clientName: p.client, brief: i.arah!, month, count, history, strategy: st && st.pillars.length ? st : null, brand, best: bestText(bestPosts(conn, u, p.client_id)) }, u.id);
      const ins = conn.prepare("INSERT INTO content_items (project_id, publish_date, platform, pillar, idea, caption, status, ai_generated) VALUES (?, ?, ?, ?, ?, ?, 'draf', 1)");
      const list = plan.items.slice(0, count);
      conn.transaction(() => {
        for (const it of list) ins.run(p.id, dateInMonth(month, it.day), it.platform, it.pillar.slice(0, 60), it.idea.slice(0, 500), it.caption.slice(0, 5000));
      })();
      return { ok: true, message: m(`${list.length} draf konten ${month} ditambahkan ke kalender.`, `${list.length} ${plural(list.length, "draft post")} for ${month} added to the calendar.`), href: `${base}/konten?m=${month}` };
    }
    case "paket_konten": {
      const c = conn.prepare("SELECT id, publish_date, platform, pillar, idea, caption FROM content_items WHERE id=? AND project_id=?").get(i.konten_id, p.id) as
        { id: number; publish_date: string; platform: string; pillar: string | null; idea: string; caption: string | null } | undefined;
      if (!c) return { ok: false, error: m("Konten ini sudah tidak ada.", "This content item no longer exists.") };
      const cross = crossPlatform(c.platform, (attachmentsFor(conn, p.id, [c.id]).get(c.id) ?? []).map((f) => f.mime));
      const best = bestPosts(conn, u, p.client_id);
      const pkg = await contentPackage({ clientName: p.client, platform: c.platform, pillar: c.pillar, idea: c.idea, caption: c.caption, strategy: strategyOf(conn, p.id), brand, cross, best: bestText(best) }, u.id);
      const tags = (list: string[]) => normalizeHashtags(list).slice(0, AI_HASHTAGS).join(" ");
      const second = cross && pkg.cross_caption?.trim() ? JSON.stringify({ platform: cross, caption: pkg.cross_caption.trim().slice(0, 2200), hashtags: tags(pkg.cross_hashtags) }) : null;
      const alts = pkg.caption_variants.map((x) => x.trim()).filter(Boolean).slice(0, 5);
      conn
        .prepare(
          `UPDATE content_items SET caption_alts=?, hashtags=?, cta=?, hook=?, script=?, shot_list=?, cross_caption=?, package_ai=1,
             caption=COALESCE(NULLIF(caption,''), ?) WHERE id=?`,
        )
        .run(JSON.stringify(alts), tags(pkg.hashtags) || null, pkg.cta.slice(0, 300) || null, pkg.hook?.slice(0, 500) || null,
          pkg.script?.slice(0, 5000) || null, toLines(pkg.shot_list), second, alts[0] ?? null, c.id);
      return { ok: true, message: best.length
        ? m(`Paket konten selesai, mengacu pada ${best.length} konten terbaik klien ini. Pilih salah satu caption.`, `Content package ready, based on this client's ${best.length} best-performing ${plural(best.length, "post")}. Choose a caption.`)
        : m("Paket konten selesai. Pilih salah satu caption.", "Content package ready. Choose a caption."), href: `${base}/konten?m=${c.publish_date.slice(0, 7)}&open=${c.id}#c${c.id}` };
    }
    case "ringkas_revisi": {
      const month = i.bulan!;
      const items = conn
        .prepare("SELECT id, idea, caption FROM content_items WHERE project_id=? AND substr(publish_date,1,7)=? AND status='revisi'")
        .all(p.id, month) as { id: number; idea: string; caption: string | null }[];
      if (!items.length) return { ok: false, error: m(`Tidak ada konten berstatus revisi di ${month}.`, `No content is awaiting revision in ${month}.`) };
      const fb = conn.prepare("SELECT body FROM content_feedback WHERE content_id=? AND kind='revisi' AND body IS NOT NULL ORDER BY id DESC LIMIT 3").pluck();
      const r = await summarizeRevisions({ clientName: p.client, items: items.map((it) => ({ ...it, comments: (fb.all(it.id) as string[]).reverse() })) }, u.id);
      const valid = new Set(items.map((x) => x.id));
      const upd = conn.prepare("UPDATE content_items SET revision_todo=? WHERE id=?");
      let n = 0;
      conn.transaction(() => {
        for (const it of r.items) {
          if (!valid.has(it.content_id)) continue; // abaikan id yang tidak diminta
          upd.run(toLines([...it.fixes, ...it.unclear.map((x) => `Tanyakan ke klien: ${x}`)]), it.content_id);
          n++;
        }
      })();
      return { ok: true, message: m(`Daftar revisi selesai untuk ${n} konten.`, `Revision list ready for ${n} ${plural(n, "post")}.`), href: `${base}/konten?m=${month}` };
    }
    case "rab": {
      const d = await draftRabStructure({ title: p.title, scope: p.scope! }, u.id);
      const r = insertRabDraft(conn, p.id, d.sections);
      if (!r.ok) return { ok: false, error: r.error };
      return { ok: true, message: m(`Draf RAB: ${r.sections} kelompok, ${r.items} baris. Volume dan harga diisi oleh tim.`, `Draft BOQ: ${r.sections} ${plural(r.sections, "section")}, ${r.items} ${plural(r.items, "item")}. The team fills in quantities and prices.`), href: `${base}/anggaran` };
    }
    case "pembelian": {
      const d = await draftPurchaseList({ title: p.title, scope: p.scope! }, u.id);
      const r = insertPurchaseDraft(conn, p.id, d.items);
      if (!r.ok) return { ok: false, error: r.error };
      return { ok: true, message: m(`Draf pembelian: ${r.items} barang. Jumlah, harga, dan vendor diisi oleh tim.`, `Draft procurement list: ${r.items} ${plural(r.items, "item")}. The team fills in quantities, prices, and vendors.`), href: `${base}/anggaran?tab=pembelian` };
    }
    case "konsep": {
      const d = await draftConcepts({ title: p.title, scope: p.scope!, brand }, u.id);
      const r = insertConcepts(conn, p.id, u.id, d.directions);
      if (!r.ok) return { ok: false, error: r.error };
      return { ok: true, message: m(`${r.items} arah konsep ditambahkan ke moodboard sebagai catatan.`, `${r.items} ${plural(r.items, "concept direction")} added to the moodboard as notes.`), href: `${base}/moodboard` };
    }
    case "media": {
      // Dikirim lewat jalur Generate biasa: pagu media, batas aktif, simpan ke Berkas proyek.
      const store = objectStore();
      const provider = mediaProvider();
      if (!store || !provider) return { ok: false, error: m("Pembuatan media belum aktif. Hubungi super admin.", "Media generation is not enabled. Contact a super admin.") };
      const video = i.media === "video";
      const model = defaultModel(provider, video ? "video" : "image", false);
      if (!model) return { ok: false, error: video ? m("Pembuatan video belum tersedia. Buat gambar terlebih dahulu.", "Video generation is not available yet. Generate an image instead.") : m("Pembuatan gambar belum tersedia. Hubungi super admin.", "Image generation is not available yet. Contact a super admin.") };
      try {
        const r = await createJob(conn, store, provider, {
          projectId: p.id, userId: u.id, model, prompt: i.prompt ?? null, ratio: fitRatio(model, i.rasio ?? null), duration: video ? 5 : null,
        });
        if (!r.ok) return { ok: false, error: r.error };
        const est = rp(r.estUsd, getKurs(conn));
        return { ok: true, message: m(`${video ? "Video" : "Gambar"} sedang dibuat (estimasi ${est}). Hasilnya tampil di Pembuatan media.`, `Generating the ${video ? "video" : "image"} (estimated ${est}). The result will appear in Media generation.`), href: `${base}/generate#g${r.id}` };
      } catch (e) {
        if (!(e instanceof StoreError)) throw e;
        console.error("[asisten media]", e);
        return { ok: false, error: m("Penyimpanan sedang mengalami gangguan. Coba lagi nanti.", "Storage is temporarily unavailable. Try again later.") };
      }
    }
    case "deck": {
      const context = projectContext(conn, p.id);
      if (!context) return { ok: false, error: m("Proyek tidak ditemukan.", "Project not found.") };
      const d = await draftDeck(hideCodes(conn, p.agency, context), brand, u.id);
      const r = insertDeckDraft(conn, p.id, u.id, d);
      if (!r.ok) return { ok: false, error: r.error };
      return { ok: true, message: m(`Draf ${r.slides} slide selesai. Periksa setiap slide sebelum dipresentasikan.`, `Draft of ${r.slides} ${plural(r.slides, "slide")} is ready. Review each slide before presenting.`), href: `${base}/presentasi/${r.id}` };
    }
  }
}

/**
 * Jalankan satu kartu. Pemanggil sudah memastikan user boleh melihat percakapannya. Akses proyek
 * dan isian diperiksa ulang di sini, karena bisa berubah sejak kartu dibuat.
 */
export async function runAction(conn: DB, u: Who, actionId: number): Promise<Done> {
  const a = getAction(conn, actionId);
  if (!a) return { ok: false, error: m("Kartu tidak ditemukan.", "Card not found.") };
  const check = checkAction(conn, u, a.kind, a.project_id, a.input as Record<string, unknown>);
  if (!check.ok) {
    if (a.status === "menunggu" || a.status === "gagal") finishAction(conn, a.id, check);
    return check;
  }
  if (!claimAction(conn, a.id, u.id)) return { ok: false, error: a.status === "selesai" ? m("Draf ini sudah dibuat.", "This draft has already been created.") : m("Kartu ini sedang diproses atau sudah dibatalkan.", "This card is in progress or has been cancelled.") };
  let r: Done;
  try {
    r = await execute(conn, u, { ...a, input: check.input });
  } catch (e) {
    if (!(e instanceof AiError)) console.error("[asisten draf]", a.kind, e);
    r = { ok: false, error: e instanceof AiError ? e.message : m("Layanan AI sedang mengalami gangguan. Coba lagi beberapa saat lagi.", "The AI service is temporarily unavailable. Try again shortly.") };
  }
  finishAction(conn, a.id, r);
  return r;
}

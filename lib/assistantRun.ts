import "server-only";
// Menjalankan kartu draf dari Asisten (lihat lib/assistantActions.ts). Logikanya sama dengan
// tombol AI lama di tiap halaman: memanggil fungsi AI di lib/ai.ts lalu menyimpan hasilnya
// sebagai draf berlabel AI. Status, angka, dan keputusan tetap diisi manusia.
import { getKurs, rp } from "./money.ts";
import type { DB } from "./db.ts";
import { m, plural } from "./i18n.ts";
import {
  AiError, draftConcepts, draftDeck, draftPurchaseList, draftRabStructure, planTasks,
} from "./ai.ts";
import { ACTIONS, checkAction, claimAction, finishAction, getAction, type ActionRow } from "./assistantActions.ts";
import { hideCodes } from "./projectNames.ts";
import { projectContext } from "./assistant.ts";
import { brandContext } from "./brands.ts";
import { mediaBrand } from "./mediaBrand.ts";
import { insertPurchaseDraft, insertRabDraft } from "./budget.ts";
import { redraftReport } from "./reportDraft.ts";
import { insertDeckDraft } from "./decks.ts";
import { insertConcepts } from "./moodboard.ts";
import { addDays, todayWIB } from "./util.ts";
import { createJob, defaultModel, fitRatio } from "./media.ts";
import { mediaProvider } from "./mediaProvider.ts";
import { objectStore, StoreError } from "./storage.ts";
import type { Agency } from "./config.ts";

type Who = { id: number; agency: Agency | "ALL"; role?: "admin" | "staff" };
type Done = { ok: true; message: string; href: string } | { ok: false; error: string };

type Proj = { id: number; code: string; agency: string; kind: string; title: string; scope: string | null; client_id: number; client: string; brand_id: number | null };

async function execute(conn: DB, u: Who, a: ActionRow): Promise<Done> {
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.kind, p.title, p.scope, p.brand_id, p.client_id, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(a.project_id) as Proj;
  const base = `/projects/${p.id}`;
  const i = a.input;
  // Kartu resmi brand proyek ini, untuk draf yang isinya bergantung pada brand (null = tanpa brand).
  const brand = p.brand_id ? (brandContext(conn, { id: u.id, agency: u.agency, role: u.role ?? "staff" }, p.brand_id)?.text ?? null) : null;
  switch (a.kind) {
    case "tugas": {
      const plan = await planTasks({ agency: p.agency, kind: p.kind, title: p.title, scope: p.scope, brand }, u.id);
      const start = todayWIB();
      const ins = conn.prepare("INSERT INTO tasks (project_id, title, due_date, ai_generated) VALUES (?, ?, ?, 1)");
      const list = plan.tasks.slice(0, 30);
      conn.transaction(() => {
        for (const t of list) ins.run(p.id, t.title.slice(0, 300), addDays(start, Math.max(0, t.offset_days)));
      })();
      return { ok: true, message: m(`${list.length} draf tugas ditambahkan. Hapus yang tidak sesuai.`, `${list.length} ${plural(list.length, "draft task")} added. Delete any that do not apply.`), href: base };
    }
    case "laporan": {
      const period = i.periode!;
      const { stray } = await redraftReport(conn, u, p.id, period);
      return { ok: true, message: stray.length
        ? m(`Draf laporan ${period} selesai. Periksa angka yang tidak ada di data: ${stray.join("; ")}.`, `Draft report for ${period} is ready. Check these figures, which are not in the data: ${stray.join("; ")}.`)
        : m(`Draf laporan ${period} selesai. Tinjau sebelum dikirim.`, `Draft report for ${period} is ready. Review it before sending.`), href: `${base}#laporan` };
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
          // Promptnya ditulis Sora setelah membaca brand ini (lib/mediaBrand.ts brandGate).
          brandId: mediaBrand(conn, { id: u.id, agency: u.agency, role: u.role ?? "staff" }, p.id)?.brandId,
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
  // Kartu lama dari jenis draf yang sudah tidak ada (mis. kalender konten).
  const check = Object.hasOwn(ACTIONS, a.kind)
    ? checkAction(conn, u, a.kind, a.project_id, a.input as Record<string, unknown>)
    : { ok: false as const, error: m("Jenis draf ini sudah tidak tersedia.", "This type of draft is no longer available.") };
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

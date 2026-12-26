// Alat baca tambahan untuk Asisten: pengetahuan (Brand Memory resmi, scope, strategi konten,
// moodboard, lead) dan menu yang menyimpan angka (invoice, petty cash, RAB, pembelian, berkas).
// Semua hanya MEMBACA, selalu dengan akun yang login dan disaring per divisi di SQL.
//
// Batas brand (PRD: pengetahuan antarbrand tidak boleh tercampur):
// - Kartu brand hanya dibaca lewat baca_brand, satu brand per jawaban, dan hanya di chat umum.
//   Chat proyek/brand sudah membawa pengetahuan brand-nya sendiri di prompt.
// - cari_pengetahuan tidak mengembalikan isi kartu brand; ia hanya menyebut brand mana yang cocok.
//   Di chat yang terikat brand, hasil proyek dibatasi ke proyek brand itu dan proyek tanpa brand.
// Angka uang dikutip apa adanya dari data; jumlah dan total dihitung kode (lib/budget.ts, lib/invoices.ts).
import type { DB } from "./db.ts";
import { AGENCIES, LEAD_STATUSES, PURCHASE_STATUSES, type Agency } from "./config.ts";
import { brandContext, listBrands, saveAiProposals, proposalTargets, BRAND_CATEGORIES } from "./brands.ts";
import { INVOICE_STATUSES, getInvoice, listInvoices } from "./invoices.ts";
import { PETTY_KINDS, categoryNamer, divisionNamer, listPetty, summarize } from "./pettyCash.ts";
import { fmtQty, fmtRp, getRab, listPurchases } from "./budget.ts";
import { listFiles } from "./files.ts";
import { fmtBytes } from "./util.ts";

export type KnowledgeUser = { id: number; agency: Agency | "ALL"; role?: "admin" | "staff" };
/** brandId = brand percakapan ini (chat brand, atau brand proyek di chat proyek); brandRead = brand yang sudah dibaca di jawaban ini. */
export type KnowledgeChat = { kind: "proyek" | "brand" | "umum"; projectId: number | null; brandId?: number | null; brandRead?: number | null };
type Result = { text: string; error: boolean };

const ok = (text: string): Result => ({ text, error: false });
const fail = (text: string): Result => ({ text, error: true });
const str = (v: unknown, max = 100) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const scopeOf = (u: KnowledgeUser) => (u.agency === "ALL" ? null : u.agency);
const actor = (u: KnowledgeUser) => ({ id: u.id, agency: u.agency, role: u.role ?? ("staff" as const) });
const like = (q: string) => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
const cut = (s: string | null | undefined, n: number) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const NOT_FOUND = "Proyek tidak ditemukan atau tidak bisa diakses pengguna ini.";

/** Proyek dari kode, atau proyek chat ini bila kode kosong; null bila tidak ada atau divisi lain. */
function project(conn: DB, u: KnowledgeUser, chat: KnowledgeChat, code: string): { id: number; code: string; title: string; agency: Agency } | null {
  const ag = scopeOf(u);
  const r = code
    ? conn.prepare("SELECT id, code, title, agency FROM projects WHERE code=? COLLATE NOCASE AND (? IS NULL OR agency=?)").get(code, ag, ag)
    : chat.projectId
      ? conn.prepare("SELECT id, code, title, agency FROM projects WHERE id=? AND (? IS NULL OR agency=?)").get(chat.projectId, ag, ag)
      : undefined;
  return (r as { id: number; code: string; title: string; agency: Agency } | undefined) ?? null;
}

// ---------------------------------------------------------------- pengetahuan

/** Cari kata kunci di scope/judul proyek, strategi konten, catatan moodboard, ringkasan lead, dan nama kartu brand. */
export function searchKnowledge(conn: DB, u: KnowledgeUser, chat: KnowledgeChat, input: Record<string, unknown>): Result {
  const q = str(input.cari, 80);
  if (q.length < 2) return fail("Isi kata kunci minimal 2 huruf.");
  const ag = scopeOf(u);
  const L = like(q);
  // Chat terikat brand: proyek brand lain tidak ikut, supaya pengetahuan antarbrand tidak tercampur.
  const bound = chat.kind !== "umum" && chat.brandId ? chat.brandId : null;
  const projFilter = `(? IS NULL OR p.agency=?) AND (? IS NULL OR p.brand_id IS NULL OR p.brand_id=?)`;
  const pargs = [ag, ag, bound, bound];
  const out: string[] = [];

  const projects = conn
    .prepare(
      `SELECT p.code, p.title, p.scope FROM projects p
       WHERE ${projFilter} AND (p.title LIKE ? ESCAPE '\\' OR p.scope LIKE ? ESCAPE '\\' OR p.code LIKE ? ESCAPE '\\')
       ORDER BY p.id DESC LIMIT 10`,
    )
    .all(...pargs, L, L, L) as { code: string; title: string; scope: string | null }[];
  if (projects.length) out.push(`Proyek (judul/scope):\n${projects.map((p) => `- ${p.code}: ${p.title}${p.scope ? ` | scope: ${cut(p.scope, 300)}` : ""}`).join("\n")}`);

  const strategies = conn
    .prepare(
      `SELECT p.code, s.brief, s.audience, s.tone, s.guardrails FROM content_strategies s JOIN projects p ON p.id=s.project_id
       WHERE ${projFilter} AND (s.brief LIKE ? ESCAPE '\\' OR s.audience LIKE ? ESCAPE '\\' OR s.tone LIKE ? ESCAPE '\\' OR s.guardrails LIKE ? ESCAPE '\\' OR s.pillars LIKE ? ESCAPE '\\')
       ORDER BY s.updated_at DESC LIMIT 6`,
    )
    .all(...pargs, L, L, L, L, L) as { code: string; brief: string; audience: string | null; tone: string | null; guardrails: string | null }[];
  if (strategies.length)
    out.push(
      `Strategi konten:\n${strategies
        .map((s) => `- ${s.code}: brief: ${cut(s.brief, 300)}${s.audience ? ` | audiens: ${cut(s.audience, 150)}` : ""}${s.tone ? ` | tone: ${cut(s.tone, 120)}` : ""}${s.guardrails ? ` | batasan: ${cut(s.guardrails, 150)}` : ""}`)
        .join("\n")}`,
    );

  const notes = conn
    .prepare(
      `SELECT p.code, n.title, n.body FROM moodboard_notes n JOIN projects p ON p.id=n.project_id
       WHERE ${projFilter} AND (n.title LIKE ? ESCAPE '\\' OR n.body LIKE ? ESCAPE '\\') ORDER BY n.id DESC LIMIT 8`,
    )
    .all(...pargs, L, L) as { code: string; title: string; body: string | null }[];
  if (notes.length) out.push(`Catatan moodboard:\n${notes.map((n) => `- ${n.code}: ${n.title}${n.body ? ` | ${cut(n.body, 250)}` : ""}`).join("\n")}`);

  // Lead tidak terikat brand; tidak ikut di chat yang terikat brand.
  if (!bound) {
    const leads = conn
      .prepare(
        `SELECT id, client_name, status, summary FROM leads WHERE (agency IS NULL OR ? IS NULL OR agency=?)
         AND (client_name LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR services LIKE ? ESCAPE '\\') ORDER BY id DESC LIMIT 6`,
      )
      .all(ag, ag, L, L, L) as { id: number; client_name: string; status: string; summary: string | null }[];
    if (leads.length) out.push(`Lead:\n${leads.map((l) => `- lead ${l.id}: ${l.client_name} [${LEAD_STATUSES[l.status as keyof typeof LEAD_STATUSES] ?? l.status}]${l.summary ? ` | ${cut(l.summary, 200)}` : ""}`).join("\n")}`);
  }

  // Kartu brand: hanya nama brand dan judul kartu resmi yang cocok, isinya lewat baca_brand.
  const brands = conn
    .prepare(
      `SELECT b.name, GROUP_CONCAT(r.title, '; ') AS titles FROM brand_entries e
       JOIN brand_revisions r ON r.id=e.verified_revision_id AND r.brand_id=e.brand_id JOIN brands b ON b.id=e.brand_id
       WHERE (? IS NULL OR b.agency=?) AND b.archived_at IS NULL AND e.archived_at IS NULL AND (? IS NULL OR b.id=?)
         AND (r.title LIKE ? ESCAPE '\\' OR r.body LIKE ? ESCAPE '\\')
       GROUP BY b.id ORDER BY b.name COLLATE NOCASE LIMIT 10`,
    )
    .all(ag, ag, bound, bound, L, L) as { name: string; titles: string }[];
  if (brands.length)
    out.push(
      `Kartu Brand Memory resmi yang cocok (isi tidak dimuat di sini${bound ? "; pengetahuan brand chat ini sudah ada di <brand>" : "; pakai baca_brand untuk satu brand"}):\n${brands.map((b) => `- ${b.name}: ${cut(b.titles, 200)}`).join("\n")}`,
    );

  return ok(out.length ? `Hasil untuk "${q}":\n\n${out.join("\n\n")}` : `Tidak ada pengetahuan yang cocok dengan "${q}".`);
}

/** Pengetahuan resmi satu brand. Hanya di chat umum, satu brand per jawaban. */
export function readBrand(conn: DB, u: KnowledgeUser, chat: KnowledgeChat, input: Record<string, unknown>): Result {
  if (chat.kind !== "umum")
    return fail(
      chat.brandId
        ? "Pengetahuan brand chat ini sudah ada di <brand>. Brand lain hanya bisa dibaca di chat umum, supaya pengetahuan antarbrand tidak tercampur."
        : "Chat proyek ini tidak terhubung ke brand. Brand lain hanya bisa dibaca di chat umum, supaya pengetahuan antarbrand tidak tercampur.",
    );
  const name = str(input.nama, 120);
  const brands = listBrands(conn, actor(u));
  if (!name) return ok(brands.length ? `Brand yang bisa dibaca: ${brands.map((b) => `${b.name} (${b.verified} kartu resmi)`).join(", ")}.` : "Belum ada brand.");
  const b = brands.find((x) => x.name.toLowerCase() === name.toLowerCase()) ?? (() => {
    const m = brands.filter((x) => x.name.toLowerCase().includes(name.toLowerCase()));
    return m.length === 1 ? m[0] : undefined;
  })();
  if (!b) return fail(`Brand "${name}" tidak ditemukan. Brand yang bisa dibaca: ${brands.map((x) => x.name).join(", ") || "-"}.`);
  if (chat.brandRead && chat.brandRead !== b.id) return fail("Satu jawaban hanya boleh memakai satu brand, supaya pengetahuannya tidak tercampur. Jawab dulu soal brand yang sudah dibaca, lalu minta pengguna bertanya lagi untuk brand lain.");
  const ctx = brandContext(conn, actor(u), b.id);
  if (!ctx) return fail(`Brand "${name}" tidak ditemukan.`);
  chat.brandRead = b.id;
  return ok(`${ctx.text}\n\nKategori yang dikenal: ${Object.values(BRAND_CATEGORIES).map((c) => c.label).join(", ")}.`);
}

// ---------------------------------------------------------------- menu

export function readLeads(conn: DB, u: KnowledgeUser, input: Record<string, unknown>): Result {
  const ag = scopeOf(u);
  const q = str(input.cari, 80);
  const st = str(input.status, 20);
  if (st && !(st in LEAD_STATUSES)) return fail(`Status lead: ${Object.keys(LEAD_STATUSES).join(", ")}.`);
  const rows = conn
    .prepare(
      `SELECT l.id, l.agency, l.client_name, l.contact_name, l.city, l.status, l.services, l.budget_text, l.deadline_text, l.summary, l.missing_info,
              date(l.created_at, '+7 hours') AS created_on, p.code AS project_code
       FROM leads l LEFT JOIN projects p ON p.id=l.project_id
       WHERE (l.agency IS NULL OR ? IS NULL OR l.agency=?) AND (? = '' OR l.status=?)
         AND (? = '' OR l.client_name LIKE ? ESCAPE '\\' OR l.summary LIKE ? ESCAPE '\\' OR l.services LIKE ? ESCAPE '\\')
       ORDER BY l.id DESC LIMIT 30`,
    )
    .all(ag, ag, st, st, q, like(q), like(q), like(q)) as {
    id: number; agency: string | null; client_name: string; contact_name: string | null; city: string | null; status: string; services: string | null;
    budget_text: string | null; deadline_text: string | null; summary: string | null; missing_info: string | null; created_on: string; project_code: string | null;
  }[];
  if (!rows.length) return ok("Tidak ada lead yang cocok.");
  return ok(
    rows
      .map((l) =>
        [
          `- lead ${l.id} (${l.created_on}) ${l.client_name}${l.contact_name ? `, kontak ${l.contact_name}` : ""}${l.city ? `, ${l.city}` : ""} | ${l.agency ? AGENCIES[l.agency as Agency] : "divisi belum dipilah"} | ${LEAD_STATUSES[l.status as keyof typeof LEAD_STATUSES] ?? l.status}${l.project_code ? ` | jadi proyek ${l.project_code}` : ""}`,
          l.services ? `  layanan: ${cut(l.services, 150)}` : "",
          l.budget_text ? `  budget (kata klien): ${cut(l.budget_text, 80)}` : "",
          l.deadline_text ? `  deadline (kata klien): ${cut(l.deadline_text, 80)}` : "",
          l.summary ? `  ringkasan: ${cut(l.summary, 300)}` : "",
          l.missing_info ? `  info kurang: ${cut(l.missing_info, 200)}` : "",
        ].filter(Boolean).join("\n"),
      )
      .join("\n"),
  );
}

export function readInvoices(conn: DB, u: KnowledgeUser, input: Record<string, unknown>): Result {
  const ag = scopeOf(u);
  const code = str(input.nomor, 30).toUpperCase();
  if (code) {
    const row = listInvoices(conn, ag, 2000).find((r) => r.code.toUpperCase() === code || r.no.toUpperCase() === code);
    const inv = row ? getInvoice(conn, row.id) : null;
    if (!inv) return fail("Invoice tidak ditemukan atau tidak bisa diakses pengguna ini.");
    const t = inv.totals;
    return ok(
      [
        `Invoice ${inv.code} (${AGENCIES[inv.agency]}) | ${INVOICE_STATUSES[inv.status]}`,
        `Kepada: ${inv.billed_to}${inv.subject ? ` | perihal: ${inv.subject}` : ""}${inv.project_code ? ` | proyek ${inv.project_code}` : ""}`,
        `Tanggal ${inv.issue_date}, jatuh tempo ${inv.due_date ?? "-"}`,
        "Baris:",
        ...inv.items.map((i) => `- ${i.description}: ${fmtQty(i.qty_milli)} ${i.unit ?? ""} x ${fmtRp(i.unit_price)} = ${fmtRp(i.total)}`),
        `Subtotal ${fmtRp(t.subtotal)}, diskon ${fmtRp(t.discount)}, pajak ${fmtRp(t.tax)}, total ${fmtRp(t.total)}, dibayar ${fmtRp(t.paid)}, sisa ${fmtRp(t.due)}.`,
        inv.note ? `Catatan: ${cut(inv.note, 300)}` : "",
      ].filter(Boolean).join("\n"),
    );
  }
  const st = str(input.status, 20);
  if (st && !(st in INVOICE_STATUSES)) return fail(`Status invoice: ${Object.keys(INVOICE_STATUSES).join(", ")}.`);
  const q = str(input.cari, 80).toLowerCase();
  const rows = listInvoices(conn, ag, 500).filter((r) => (!st || r.status === st) && (!q || `${r.billed_to} ${r.subject} ${r.project_title ?? ""}`.toLowerCase().includes(q)));
  if (!rows.length) return ok("Tidak ada invoice yang cocok.");
  const lines = rows.slice(0, 40).map((r) => `- ${r.code} | ${r.issue_date} | ${r.billed_to}${r.subject ? ` (${cut(r.subject, 60)})` : ""} | ${INVOICE_STATUSES[r.status]} | total ${fmtRp(r.total)} | sisa ${fmtRp(r.due)}${r.due_date ? ` | jatuh tempo ${r.due_date}` : ""}`);
  const open = rows.filter((r) => r.status === "terkirim").reduce((s, r) => s + r.due, 0);
  return ok(`${lines.join("\n")}${rows.length > 40 ? `\n(${rows.length - 40} invoice lain tidak dimuat; persempit pencarian)` : ""}\nSisa tagihan invoice berstatus Terkirim di daftar ini: ${fmtRp(open)}.`);
}

export function readPetty(conn: DB, u: KnowledgeUser, input: Record<string, unknown>, today: string): Result {
  const month = str(input.bulan, 7) || today.slice(0, 7);
  if (!MONTH_RE.test(month)) return fail("Format bulan harus YYYY-MM.");
  const ag = scopeOf(u);
  const s = summarize(conn, ag, month);
  const rows = listPetty(conn, ag, month);
  const catName = categoryNamer(conn);
  const divName = divisionNamer(conn);
  const head = [
    `Petty cash ${month}: keluar ${fmtRp(s.out)}, isi kas ${fmtRp(s.topup)}, ${s.count} catatan.`,
    `Saldo sampai akhir ${month}: ${s.byAgency.map((b) => `${divName(b.agency)} ${fmtRp(b.balance)}`).join(", ") || fmtRp(0)}.`,
    s.byCategory.length ? `Pengeluaran per kategori: ${s.byCategory.map((c) => `${catName(c.category)} ${fmtRp(c.total)}`).join(", ")}.` : "",
  ].filter(Boolean);
  const list = rows.slice(0, 60).map((e) => `- ${e.entry_date} ${PETTY_KINDS[e.kind]} ${fmtRp(e.amount)} | ${e.description}${e.category ? ` | ${catName(e.category)}` : ""}${e.project_code ? ` | ${e.project_code}` : ""} | ${divName(e.agency)} | dicatat ${e.creator ?? "-"}`);
  return ok(`${head.join("\n")}${list.length ? `\n${list.join("\n")}` : ""}${rows.length > 60 ? `\n(${rows.length - 60} catatan lain tidak dimuat)` : ""}`);
}

export function readBudget(conn: DB, u: KnowledgeUser, chat: KnowledgeChat, input: Record<string, unknown>): Result {
  const p = project(conn, u, chat, str(input.kode_proyek, 40));
  if (!p) return fail(`${NOT_FOUND} Isi kode_proyek.`);
  if (p.agency !== "WPB") return fail(`RAB dan pembelian hanya ada di proyek WP Build; ${p.code} milik ${AGENCIES[p.agency]}.`);
  const rab = getRab(conn, p.id);
  const buy = listPurchases(conn, p.id);
  const out = [`Anggaran ${p.code} ${p.title}.`];
  out.push(
    rab.sections.length
      ? `RAB: total ${fmtRp(rab.total)}, ${rab.items} baris${rab.incomplete ? `, ${rab.incomplete} baris angkanya belum lengkap` : ""}.\n${rab.sections
          .map((s) => `## ${s.name} (subtotal ${fmtRp(s.subtotal)})\n${s.items.slice(0, 40).map((i) => `- ${i.description}: ${i.qty_milli === null ? "volume -" : `${fmtQty(i.qty_milli)} ${i.unit ?? ""}`} x ${fmtRp(i.unit_price)} = ${fmtRp(i.total)}`).join("\n")}`)
          .join("\n")}`
      : "RAB: belum ada.",
  );
  out.push(
    buy.rows.length
      ? `Pembelian: total ${fmtRp(buy.total)} (tidak termasuk batal), sudah diterima ${fmtRp(buy.received)}${buy.incomplete ? `, ${buy.incomplete} baris angkanya belum lengkap` : ""}.\n${buy.rows
          .slice(0, 80)
          .map((r) => `- id ${r.id}: ${r.item}${r.spec ? ` (${cut(r.spec, 60)})` : ""} | ${PURCHASE_STATUSES[r.status as keyof typeof PURCHASE_STATUSES] ?? r.status} | ${r.qty_milli === null ? "jumlah -" : `${fmtQty(r.qty_milli)} ${r.unit ?? ""}`} x ${fmtRp(r.unit_price)} = ${fmtRp(r.total)}${r.vendor ? ` | vendor ${r.vendor}` : ""}${r.needed_by ? ` | butuh ${r.needed_by}` : ""}${r.pic ? ` | PIC ${r.pic}` : ""}`)
          .join("\n")}`
      : "Pembelian: belum ada.",
  );
  return ok(out.join("\n\n"));
}

export function readFiles(conn: DB, u: KnowledgeUser, chat: KnowledgeChat, input: Record<string, unknown>): Result {
  const p = project(conn, u, chat, str(input.kode_proyek, 40));
  if (!p) return fail(`${NOT_FOUND} Isi kode_proyek.`);
  const f = listFiles(conn, p.id, 80);
  if (!f.count) return ok(`Belum ada berkas di ${p.code}.`);
  const where = (r: { content_id: number | null; board: number; drawing_id: number | null; pano: number }) =>
    r.board ? "moodboard" : r.drawing_id ? "gambar kerja" : r.pano ? "panorama" : r.content_id ? "lampiran konten" : "berkas proyek";
  return ok(
    `${f.count} berkas di ${p.code} (${fmtBytes(f.bytes)}). Isi berkas tidak dibaca alat ini; untuk membahas isinya, minta pengguna melampirkannya di chat.\n${f.rows
      .map((r) => `- ${r.name} | ${where(r)} | ${fmtBytes(r.size_bytes)} | ${r.uploaded_on}${r.uploader ? ` oleh ${r.uploader}` : ""}`)
      .join("\n")}`,
  );
}

/**
 * Usulan kartu Brand Memory dari percakapan: masuk antrean persetujuan brand yang sudah ada
 * (draf, tidak pernah langsung resmi). Brand = brand chat ini; di chat umum, brand yang dibaca di
 * jawaban ini atau yang disebut namanya (satu brand per jawaban).
 */
export function proposeBrandCard(conn: DB, u: KnowledgeUser, chat: KnowledgeChat, input: Record<string, unknown>): Result {
  let brandId = chat.kind !== "umum" ? chat.brandId ?? null : null;
  if (chat.kind !== "umum" && !brandId) return fail("Chat proyek ini tidak terhubung ke brand. Hubungkan proyek ke brand dulu, atau usulkan dari chat umum.");
  if (chat.kind === "umum") {
    const name = str(input.brand, 120).toLowerCase();
    const b = listBrands(conn, actor(u)).find((x) => x.name.toLowerCase() === name);
    if (!b) return fail("Isi nama brand persis (lihat baca_brand tanpa nama).");
    if (chat.brandRead && chat.brandRead !== b.id) return fail("Satu jawaban hanya boleh memakai satu brand.");
    brandId = b.id;
    chat.brandRead = b.id;
  }
  const category = str(input.kategori, 40);
  if (!(category in BRAND_CATEGORIES)) return fail(`Kategori: ${Object.keys(BRAND_CATEGORIES).join(", ")}.`);
  const entryId = typeof input.kartu_id === "number" && Number.isSafeInteger(input.kartu_id) ? input.kartu_id : null;
  if (entryId !== null && !proposalTargets(conn, actor(u), brandId!).some((t) => t.id === entryId)) return fail("Kartu tidak ditemukan atau sedang menunggu persetujuan perubahan lain.");
  const r = saveAiProposals(conn, actor(u), brandId!, [{ entryId, category, title: str(input.judul, 200), body: typeof input.isi === "string" ? input.isi.trim().slice(0, 8000) : "", reason: str(input.alasan, 300) }], "Chat Sora");
  if (!r.created && !r.revised) return fail(`Usulan ditolak: ${r.skipped.join("; ") || "isian tidak lengkap"}.`);
  return ok(`Usulan kartu masuk menu Persetujuan (/persetujuan). Belum jadi pengetahuan resmi sampai admin menyetujui.`);
}

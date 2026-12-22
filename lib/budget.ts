// Anggaran proyek WP Build: RAB dan daftar pembelian. Tidak bergantung pada Next.js.
// Aturan dasar: angka (volume, harga) hanya dari manusia; jumlah per baris, subtotal, dan total
// dihitung di sini setiap kali ditampilkan dan tidak pernah disimpan. AI hanya boleh mengisi
// teks (uraian, satuan, spesifikasi): fungsi draf di bawah tidak menerima angka sama sekali.
import type { DB } from "./db.ts";
import { PURCHASE_STATUSES, isKey } from "./config.ts";
import { isIsoDate } from "./util.ts";
import { m } from "./i18n.ts";

// Batas dipilih supaya semua penjumlahan tetap bilangan bulat yang aman di JavaScript:
// paling banyak 1.000 baris x Rp 1 triliun = 1e15, di bawah 2^53 (sekitar 9e15).
export const MAX_QTY_MILLI = 9_999_999_999; // volume sampai 9.999.999,999
export const MAX_UNIT_PRICE = 99_999_999_999; // harga satuan sampai Rp 99,9 miliar
export const MAX_LINE_TOTAL = 1_000_000_000_000; // satu baris sampai Rp 1 triliun
export const MAX_RAB_SECTIONS = 60;
export const MAX_RAB_ITEMS = 1000;
export const MAX_PURCHASES = 1000;

type Parsed = { ok: true; value: number | null } | { ok: false };

/** "12.5" -> 12500. Hanya bentuk baku dari <input type=number>: angka, titik desimal, maksimal 3 desimal. Kosong = belum diisi. */
export function parseQty(s: string | null | undefined): Parsed {
  const t = s?.trim() ?? "";
  if (!t) return { ok: true, value: null };
  const m = /^(\d{1,7})(?:\.(\d{1,3}))?$/.exec(t);
  if (!m) return { ok: false };
  return { ok: true, value: Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0")) };
}

/** "150000" -> 150000 (Rupiah bulat, tanpa pemisah). Kosong = belum diisi. */
export function parsePrice(s: string | null | undefined): Parsed {
  const t = s?.trim() ?? "";
  if (!t) return { ok: true, value: null };
  if (!/^\d{1,11}$/.test(t)) return { ok: false };
  return { ok: true, value: Number(t) };
}

/** Jumlah satu baris = volume x harga satuan, dibulatkan ke Rupiah terdekat. null bila salah satunya belum diisi. */
export function lineTotal(qtyMilli: number | null, unitPrice: number | null): number | null {
  if (qtyMilli === null || unitPrice === null) return null;
  return Number((BigInt(qtyMilli) * BigInt(unitPrice) + 500n) / 1000n);
}

/** 12500 -> "12.5": nilai untuk <input type=number>. */
export function qtyInput(qtyMilli: number | null): string {
  if (qtyMilli === null) return "";
  const frac = String(qtyMilli % 1000).padStart(3, "0").replace(/0+$/, "");
  return `${Math.trunc(qtyMilli / 1000)}${frac ? `.${frac}` : ""}`;
}

/** 12500 -> "12,5" (tampilan Indonesia). */
export function fmtQty(qtyMilli: number | null): string {
  return qtyMilli === null ? "-" : (qtyMilli / 1000).toLocaleString("id-ID", { maximumFractionDigits: 3 });
}

/** 1500000 -> "Rp 1.500.000". */
export function fmtRp(n: number | null): string {
  return n === null ? "-" : `Rp ${n.toLocaleString("id-ID")}`;
}

const clean = (s: string | null | undefined, max: number): string => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

type Numbers = { ok: true; qty: number | null; price: number | null } | { ok: false; error: string };

function parseNumbers(qty: string | null | undefined, price: string | null | undefined): Numbers {
  const q = parseQty(qty);
  if (!q.ok) return { ok: false, error: m("volume harus berupa angka dengan maksimal 3 desimal", "quantity must be a number with up to 3 decimals") };
  const p = parsePrice(price);
  if (!p.ok) return { ok: false, error: m("harga satuan harus berupa Rupiah bulat tanpa titik atau koma", "unit price must be a whole Rupiah amount without separators") };
  const total = lineTotal(q.value, p.value);
  if (total !== null && total > MAX_LINE_TOTAL) return { ok: false, error: m("jumlah baris melebihi Rp 1 triliun", "line amount exceeds Rp 1 trillion") };
  return { ok: true, qty: q.value, price: p.value };
}

// ---------- RAB ----------

export type RabItem = { id: number; description: string; unit: string | null; qty_milli: number | null; unit_price: number | null; ai_generated: number; total: number | null };
export type RabSection = { id: number; name: string; items: RabItem[]; subtotal: number; incomplete: number };
export type Rab = { sections: RabSection[]; total: number; items: number; incomplete: number };

/** RAB lengkap satu proyek. Baris yang volume atau harganya belum diisi tidak ikut dijumlahkan dan dihitung di `incomplete`. */
export function getRab(conn: DB, projectId: number): Rab {
  const sections = (conn.prepare("SELECT id, name FROM rab_sections WHERE project_id=? ORDER BY id").all(projectId) as { id: number; name: string }[])
    .map((s): RabSection => ({ ...s, items: [], subtotal: 0, incomplete: 0 }));
  const byId = new Map(sections.map((s) => [s.id, s]));
  const rows = conn
    .prepare(`SELECT i.id, i.section_id, i.description, i.unit, i.qty_milli, i.unit_price, i.ai_generated
      FROM rab_items i JOIN rab_sections s ON s.id=i.section_id WHERE s.project_id=? ORDER BY i.id`)
    .all(projectId) as (Omit<RabItem, "total"> & { section_id: number })[];
  for (const { section_id, ...r } of rows) {
    const s = byId.get(section_id)!;
    const total = lineTotal(r.qty_milli, r.unit_price);
    s.items.push({ ...r, total });
    if (total === null) s.incomplete++;
    else s.subtotal += total;
  }
  return {
    sections,
    total: sections.reduce((a, s) => a + s.subtotal, 0),
    items: rows.length,
    incomplete: sections.reduce((a, s) => a + s.incomplete, 0),
  };
}

type Result = { ok: true } | { ok: false; error: string };

export function addRabSection(conn: DB, projectId: number, name: string | null): ({ ok: true; id: number }) | { ok: false; error: string } {
  const n = clean(name, 120);
  if (!n) return { ok: false, error: m("Nama kelompok wajib diisi.", "Section name is required.") };
  const count = conn.prepare("SELECT COUNT(*) FROM rab_sections WHERE project_id=?").pluck().get(projectId) as number;
  if (count >= MAX_RAB_SECTIONS) return { ok: false, error: m(`RAB maksimal ${MAX_RAB_SECTIONS} kelompok.`, `The BOQ can have up to ${MAX_RAB_SECTIONS} sections.`) };
  return { ok: true, id: Number(conn.prepare("INSERT INTO rab_sections (project_id, name) VALUES (?, ?)").run(projectId, n).lastInsertRowid) };
}

/** Menghapus kelompok beserta semua barisnya. */
export function deleteRabSection(conn: DB, projectId: number, sectionId: number): boolean {
  return conn.prepare("DELETE FROM rab_sections WHERE id=? AND project_id=?").run(sectionId, projectId).changes === 1;
}

export function deleteRabItem(conn: DB, projectId: number, itemId: number): boolean {
  return conn
    .prepare("DELETE FROM rab_items WHERE id=? AND section_id IN (SELECT id FROM rab_sections WHERE project_id=?)")
    .run(itemId, projectId).changes === 1;
}

export type RabRowInput = { description: string | null; unit: string | null; qty: string | null; price: string | null };

/** Cap isi satu baris. Form mengirimnya kembali supaya baris yang tidak disentuh tidak menimpa perubahan orang lain. */
export function rabSnap(i: Pick<RabItem, "description" | "unit" | "qty_milli" | "unit_price">): string {
  return JSON.stringify([i.description, i.unit ?? "", i.qty_milli, i.unit_price]);
}

/**
 * Simpan satu kelompok: nama, baris lama yang diubah, dan satu baris baru (opsional).
 * `rows` dikunci id baris; id yang bukan milik kelompok ini diabaikan. Baris yang isinya sama
 * dengan `was` (cap saat form dimuat) dilewati. Baris yang tidak valid tidak disimpan dan
 * dilaporkan di `rejected`; baris lain tetap tersimpan.
 */
export function saveRabSection(
  conn: DB, projectId: number, sectionId: number,
  input: { name: string | null; rows: Map<number, RabRowInput & { was: string | null }>; add: RabRowInput | null },
): { ok: true; changed: number; added: number; rejected: string[] } | { ok: false; error: string } {
  return conn.transaction(() => {
    const section = conn.prepare("SELECT id, name FROM rab_sections WHERE id=? AND project_id=?").get(sectionId, projectId) as { id: number; name: string } | undefined;
    if (!section) return { ok: false as const, error: m("Kelompok tidak ditemukan atau sudah dihapus.", "The section was not found or has been deleted.") };
    const rejected: string[] = [];
    let changed = 0, added = 0;
    const name = clean(input.name, 120);
    if (name && name !== section.name) {
      conn.prepare("UPDATE rab_sections SET name=? WHERE id=?").run(name, sectionId);
      changed++;
    }
    const upd = conn.prepare("UPDATE rab_items SET description=?, unit=?, qty_milli=?, unit_price=? WHERE id=?");
    const items = conn.prepare("SELECT id, description, unit, qty_milli, unit_price FROM rab_items WHERE section_id=? ORDER BY id").all(sectionId) as Omit<RabItem, "total" | "ai_generated">[];
    for (const it of items) {
      const row = input.rows.get(it.id);
      if (!row) continue;
      const description = clean(row.description, 300);
      const label = description || it.description;
      if (!description) { rejected.push(m(`"${label}": uraian tidak boleh kosong`, `"${label}": description is required`)); continue; }
      const n = parseNumbers(row.qty, row.price);
      if (!n.ok) { rejected.push(`"${label}": ${n.error}`); continue; }
      const next = { description, unit: clean(row.unit, 20) || null, qty_milli: n.qty, unit_price: n.price };
      const snap = rabSnap(next);
      if (snap === row.was || snap === rabSnap(it)) continue;
      upd.run(next.description, next.unit, next.qty_milli, next.unit_price, it.id);
      changed++;
    }
    if (input.add) {
      const description = clean(input.add.description, 300);
      const typed = [input.add.unit, input.add.qty, input.add.price].some((v) => v?.trim());
      if (!description) {
        if (typed) rejected.push(m("baris baru: uraian wajib diisi", "new line: description is required"));
      } else {
        const n = parseNumbers(input.add.qty, input.add.price);
        const count = conn.prepare("SELECT COUNT(*) FROM rab_items i JOIN rab_sections s ON s.id=i.section_id WHERE s.project_id=?").pluck().get(projectId) as number;
        if (!n.ok) rejected.push(`"${description}": ${n.error}`);
        else if (count >= MAX_RAB_ITEMS) rejected.push(m(`"${description}": RAB sudah mencapai ${MAX_RAB_ITEMS} baris`, `"${description}": the BOQ already has ${MAX_RAB_ITEMS} lines`));
        else {
          conn.prepare("INSERT INTO rab_items (section_id, description, unit, qty_milli, unit_price) VALUES (?, ?, ?, ?, ?)")
            .run(sectionId, description, clean(input.add.unit, 20) || null, n.qty, n.price);
          added++;
        }
      }
    }
    return { ok: true as const, changed, added, rejected };
  })();
}

/**
 * Masukkan draf struktur dari AI: kelompok, uraian, dan satuan saja. Volume dan harga selalu
 * kosong (fungsi ini tidak punya parameter angka). Hanya untuk RAB yang masih kosong.
 */
export function insertRabDraft(conn: DB, projectId: number, sections: { name: string; items: { description: string; unit: string }[] }[]): { ok: true; sections: number; items: number } | { ok: false; error: string } {
  return conn.transaction(() => {
    if ((conn.prepare("SELECT COUNT(*) FROM rab_sections WHERE project_id=?").pluck().get(projectId) as number) > 0)
      return { ok: false as const, error: m("RAB sudah berisi data. Draf AI hanya tersedia untuk RAB kosong.", "The BOQ already has data. AI drafts are only available for an empty BOQ.") };
    const insS = conn.prepare("INSERT INTO rab_sections (project_id, name) VALUES (?, ?)");
    const insI = conn.prepare("INSERT INTO rab_items (section_id, description, unit, ai_generated) VALUES (?, ?, ?, 1)");
    let ns = 0, ni = 0;
    for (const s of sections.slice(0, 20)) {
      const name = clean(s.name, 120);
      const items = s.items.map((i) => ({ d: clean(i.description, 300), u: clean(i.unit, 20) })).filter((i) => i.d).slice(0, 40);
      if (!name || items.length === 0) continue;
      const sid = insS.run(projectId, name).lastInsertRowid;
      ns++;
      for (const i of items) { insI.run(sid, i.d, i.u || null); ni++; }
    }
    if (ni === 0) return { ok: false as const, error: m("Hasil AI tidak dapat digunakan. Coba lagi atau lengkapi lingkup pekerjaan.", "The AI result could not be used. Try again or add more detail to the scope.") };
    return { ok: true as const, sections: ns, items: ni };
  })();
}

// ---------- Pembelian ----------

export type Purchase = {
  id: number; item: string; spec: string | null; unit: string | null; qty_milli: number | null; unit_price: number | null;
  vendor: string | null; needed_by: string | null; status: string; pic_id: number | null; pic: string | null; ai_generated: number; total: number | null;
};
export type Purchases = { rows: Purchase[]; total: number; received: number; incomplete: number };

const STATUS_ORDER = Object.keys(PURCHASE_STATUSES);

/**
 * Daftar pembelian satu proyek, urut status lalu tanggal butuh. `total` = semua yang tidak batal,
 * `received` = yang sudah diterima; baris tidak batal yang angkanya belum lengkap dihitung di `incomplete`.
 */
export function listPurchases(conn: DB, projectId: number): Purchases {
  const rows = (conn
    .prepare(`SELECT p.id, p.item, p.spec, p.unit, p.qty_milli, p.unit_price, p.vendor, p.needed_by, p.status, p.pic_id, u.name AS pic, p.ai_generated
      FROM purchases p LEFT JOIN users u ON u.id=p.pic_id WHERE p.project_id=? ORDER BY p.needed_by IS NULL, p.needed_by, p.id`)
    .all(projectId) as Omit<Purchase, "total">[])
    .map((r): Purchase => ({ ...r, total: lineTotal(r.qty_milli, r.unit_price) }));
  const rank = (s: string) => { const i = STATUS_ORDER.indexOf(s); return i < 0 ? STATUS_ORDER.length : i; };
  rows.sort((a, b) => rank(a.status) - rank(b.status)); // stabil: urutan tanggal dari SQL dipertahankan
  let total = 0, received = 0, incomplete = 0;
  for (const r of rows) {
    if (r.status === "batal") continue;
    if (r.total === null) { incomplete++; continue; }
    total += r.total;
    if (r.status === "diterima") received += r.total;
  }
  return { rows, total, received, incomplete };
}

export type PurchaseInput = {
  item: string | null; spec: string | null; unit: string | null; qty: string | null; price: string | null;
  vendor: string | null; neededBy: string | null; status: string | null; picId: number | null;
};

/** Tambah (id null) atau ubah satu pembelian. PIC harus anggota divisi proyek atau super admin. */
export function savePurchase(conn: DB, projectId: number, id: number | null, input: PurchaseInput): Result {
  const item = clean(input.item, 200);
  if (!item) return { ok: false, error: m("Nama barang atau jasa wajib diisi.", "The goods or service name is required.") };
  const n = parseNumbers(input.qty, input.price);
  if (!n.ok) return { ok: false, error: `"${item}": ${n.error}.` };
  const neededBy = input.neededBy?.trim() || null;
  if (neededBy !== null && !isIsoDate(neededBy)) return { ok: false, error: m("Tanggal tidak valid.", "Invalid date.") };
  const status = input.status ?? "rencana";
  if (!isKey(PURCHASE_STATUSES, status)) return { ok: false, error: m("Status tidak dikenali.", "Unknown status.") };
  if (input.picId !== null) {
    const okPic = conn
      .prepare("SELECT 1 FROM users u JOIN projects p ON p.id=? WHERE u.id=? AND u.agency IN (p.agency, 'ALL')")
      .get(projectId, input.picId);
    if (!okPic) return { ok: false, error: m("PIC harus berasal dari divisi proyek ini.", "The assignee must belong to this project's division.") };
  }
  const vals = [item, clean(input.spec, 500) || null, clean(input.unit, 20) || null, n.qty, n.price, clean(input.vendor, 120) || null, neededBy, status, input.picId];
  if (id === null) {
    const count = conn.prepare("SELECT COUNT(*) FROM purchases WHERE project_id=?").pluck().get(projectId) as number;
    if (count >= MAX_PURCHASES) return { ok: false, error: m(`Daftar pembelian maksimal ${MAX_PURCHASES} baris.`, `The procurement list can have up to ${MAX_PURCHASES} lines.`) };
    conn.prepare("INSERT INTO purchases (item, spec, unit, qty_milli, unit_price, vendor, needed_by, status, pic_id, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(...vals, projectId);
    return { ok: true };
  }
  const done = conn.prepare("UPDATE purchases SET item=?, spec=?, unit=?, qty_milli=?, unit_price=?, vendor=?, needed_by=?, status=?, pic_id=? WHERE id=? AND project_id=?").run(...vals, id, projectId);
  return done.changes === 1 ? { ok: true } : { ok: false, error: m("Pembelian tidak ditemukan atau sudah dihapus.", "The purchase was not found or has been deleted.") };
}

export function deletePurchase(conn: DB, projectId: number, id: number): boolean {
  return conn.prepare("DELETE FROM purchases WHERE id=? AND project_id=?").run(id, projectId).changes === 1;
}

/** Draf daftar barang dari AI: nama, spesifikasi, satuan. Tanpa volume, harga, atau vendor. Hanya untuk daftar yang masih kosong. */
export function insertPurchaseDraft(conn: DB, projectId: number, items: { item: string; spec: string; unit: string }[]): { ok: true; items: number } | { ok: false; error: string } {
  return conn.transaction(() => {
    if ((conn.prepare("SELECT COUNT(*) FROM purchases WHERE project_id=?").pluck().get(projectId) as number) > 0)
      return { ok: false as const, error: m("Daftar pembelian sudah berisi data. Draf AI hanya tersedia untuk daftar kosong.", "The procurement list already has data. AI drafts are only available for an empty list.") };
    const ins = conn.prepare("INSERT INTO purchases (project_id, item, spec, unit, ai_generated) VALUES (?, ?, ?, ?, 1)");
    let n = 0;
    for (const i of items.slice(0, 60)) {
      const item = clean(i.item, 200);
      if (!item) continue;
      ins.run(projectId, item, clean(i.spec, 500) || null, clean(i.unit, 20) || null);
      n++;
    }
    if (n === 0) return { ok: false as const, error: m("Hasil AI tidak dapat digunakan. Coba lagi atau lengkapi lingkup pekerjaan.", "The AI result could not be used. Try again or add more detail to the scope.") };
    return { ok: true as const, items: n };
  })();
}

"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { AiError, draftPurchaseList, draftRabStructure } from "@/lib/ai";
import {
  addRabSection, deletePurchase, deleteRabItem, deleteRabSection, insertPurchaseDraft, insertRabDraft, savePurchase, saveRabSection,
  type RabRowInput,
} from "@/lib/budget";
import { db } from "@/lib/db";
import { intOrNull, str } from "@/lib/util";

// Anggaran hanya untuk proyek WP Build. Aturan akses sama dengan tugas: semua anggota divisi
// proyek (dan super admin) boleh melihat dan mengubah.
type Proj = { id: number; agency: string; title: string; scope: string | null };

async function gate(fd: FormData): Promise<{ userId: number; p: Proj; path: string }> {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const p = id ? (db().prepare("SELECT id, agency, title, scope FROM projects WHERE id=?").get(id) as Proj | undefined) : undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) redirect("/projects");
  return { userId: user.id, p, path: `/projects/${p.id}/anggaran` };
}

/** Kembali ke halaman dengan pesan. `at` = id elemen (mis. "s12", "p7") tempat pesan ditampilkan dan halaman digulir. */
function back(path: string, kind: "ok" | "err", msg: string, opt: { tab?: "pembelian"; at?: string } = {}): never {
  redirect(`${path}?${opt.tab ? `tab=${opt.tab}&` : ""}${opt.at ? `at=${opt.at}&` : ""}${kind}=${encodeURIComponent(msg)}${opt.at ? `#${opt.at}` : ""}`);
}

function aiMessage(e: unknown): string {
  if (e instanceof AiError) return e.message;
  console.error("[anggaran]", e);
  return "Terjadi kesalahan saat memanggil AI.";
}

const rowFrom = (fd: FormData, key: string | number): RabRowInput => ({
  description: str(fd, `d_${key}`, 400), unit: str(fd, `u_${key}`, 40), qty: str(fd, `q_${key}`, 40), price: str(fd, `p_${key}`, 40),
});

// ---------- RAB ----------

export async function addSection(fd: FormData) {
  const { p, path } = await gate(fd);
  const r = addRabSection(db(), p.id, str(fd, "name", 200));
  if (!r.ok) back(path, "err", r.error);
  back(path, "ok", "Kelompok pekerjaan ditambahkan. Isi barisnya di bawah.", { at: `s${r.id}` });
}

export async function saveSection(fd: FormData) {
  const { p, path } = await gate(fd);
  const sectionId = intOrNull(fd, "section_id");
  if (!sectionId) back(path, "err", "Kelompok pekerjaan tidak ditemukan.");
  // Id baris diambil dari nama kolom form; lib hanya memakai id yang memang milik kelompok ini.
  const rows = new Map<number, RabRowInput & { was: string | null }>();
  for (const key of fd.keys()) {
    const m = /^d_(\d{1,15})$/.exec(key);
    if (m) rows.set(Number(m[1]), { ...rowFrom(fd, m[1]), was: str(fd, `w_${m[1]}`, 1000) });
  }
  const r = saveRabSection(db(), p.id, sectionId, { name: str(fd, "name", 200), rows, add: rowFrom(fd, "new") });
  if (!r.ok) back(path, "err", r.error);
  const at = `s${sectionId}`;
  const done = [r.changed ? `${r.changed} perubahan disimpan` : "", r.added ? "1 baris ditambahkan" : ""].filter(Boolean).join(", ");
  if (r.rejected.length) back(path, "err", `${done ? `${done}, tetapi ` : ""}${r.rejected.length} baris TIDAK disimpan: ${r.rejected.slice(0, 5).join("; ")}${r.rejected.length > 5 ? "; dan lainnya" : ""}.`, { at });
  back(path, "ok", done ? `${done[0].toUpperCase()}${done.slice(1)}.` : "Tidak ada yang berubah.", { at });
}

/**
 * Hapus satu baris. Id baris diikat lewat .bind() di halaman: tombol dengan formAction tidak bisa
 * membawa name/value sendiri (React memakainya untuk menandai aksi). Nilai dari klien tetap
 * tidak dipercaya: lib hanya menghapus baris yang memang milik proyek ini.
 */
export async function removeItem(itemId: number, fd: FormData) {
  const { p, path } = await gate(fd);
  const sectionId = intOrNull(fd, "section_id");
  const ok = deleteRabItem(db(), p.id, Number.isSafeInteger(itemId) ? itemId : 0);
  back(path, ok ? "ok" : "err", ok ? "Baris dihapus." : "Baris tidak ditemukan.", { at: sectionId ? `s${sectionId}` : undefined });
}

export async function removeSection(fd: FormData) {
  const { p, path } = await gate(fd);
  const ok = deleteRabSection(db(), p.id, intOrNull(fd, "section_id") ?? 0);
  back(path, ok ? "ok" : "err", ok ? "Kelompok pekerjaan dan semua barisnya dihapus." : "Kelompok pekerjaan tidak ditemukan.");
}

const scopeOf = (p: Proj, path: string, tab?: "pembelian"): string => {
  if (!p.scope || p.scope.length < 20) back(path, "err", "Isi scope proyek dulu di halaman proyek (minimal 20 karakter) agar AI punya bahan.", { tab });
  return p.scope;
};

export async function aiRabDraft(fd: FormData) {
  const { userId, p, path } = await gate(fd);
  const scope = scopeOf(p, path);
  let draft;
  try {
    draft = await draftRabStructure({ title: p.title, scope }, userId);
  } catch (e) {
    back(path, "err", aiMessage(e));
  }
  const r = insertRabDraft(db(), p.id, draft.sections);
  if (!r.ok) back(path, "err", r.error);
  back(path, "ok", `Kerangka draf dari AI: ${r.sections} kelompok, ${r.items} baris. Periksa, hapus yang tidak sesuai, lalu isi volume dan harga.`);
}

// ---------- Pembelian ----------

export async function savePurchaseAction(fd: FormData) {
  const { p, path } = await gate(fd);
  const id = intOrNull(fd, "id");
  const r = savePurchase(db(), p.id, id, {
    item: str(fd, "item", 300), spec: str(fd, "spec", 700), unit: str(fd, "unit", 40), qty: str(fd, "qty", 40), price: str(fd, "price", 40),
    vendor: str(fd, "vendor", 200), neededBy: str(fd, "needed_by", 10), status: str(fd, "status", 20), picId: intOrNull(fd, "pic_id"),
  });
  if (!r.ok) back(path, "err", r.error, { tab: "pembelian", at: id ? `p${id}` : "baru" });
  back(path, "ok", id ? "Pembelian disimpan." : "Pembelian ditambahkan.", { tab: "pembelian" });
}

export async function removePurchase(fd: FormData) {
  const { p, path } = await gate(fd);
  const ok = deletePurchase(db(), p.id, intOrNull(fd, "id") ?? 0);
  back(path, ok ? "ok" : "err", ok ? "Pembelian dihapus." : "Pembelian tidak ditemukan.", { tab: "pembelian" });
}

export async function aiPurchaseDraft(fd: FormData) {
  const { userId, p, path } = await gate(fd);
  const scope = scopeOf(p, path, "pembelian");
  let draft;
  try {
    draft = await draftPurchaseList({ title: p.title, scope }, userId);
  } catch (e) {
    back(path, "err", aiMessage(e), { tab: "pembelian" });
  }
  const r = insertPurchaseDraft(db(), p.id, draft.items);
  if (!r.ok) back(path, "err", r.error, { tab: "pembelian" });
  back(path, "ok", `Daftar draf dari AI: ${r.items} barang. Periksa, hapus yang tidak perlu, lalu isi jumlah, harga, dan vendor.`, { tab: "pembelian" });
}

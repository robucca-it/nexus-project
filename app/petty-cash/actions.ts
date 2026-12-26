"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { after } from "next/server";
import { z } from "zod";
import { addCategory, addDivision, createPetty, deleteCategory, deleteDivision, getPettyEntry, mayEditCategories, mayEditDivisions, mayEditPetty, renameCategory, renameDivision, updatePetty, type PettyInput } from "@/lib/pettyCash";
import { beginReceipt, deleteEntryWithReceipts, finishReceipt, receiptEntry, removeReceipt, sweepStaleReceipts } from "@/lib/pettyReceipts";
import { objectStore, StoreError, type PutTarget } from "@/lib/storage";
import { intOrNull, str } from "@/lib/util";
import { m } from "@/lib/i18n";

// Petty cash: semua anggota divisi (dan super admin) boleh mencatat. Mengubah atau menghapus hanya
// yang mencatatnya atau admin divisi itu / super admin (lib/pettyCash.ts mayEditPetty).

function back(path: string, kind: "ok" | "err", msg: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg)}`);
}

function inputFrom(fd: FormData): PettyInput {
  return {
    kind: str(fd, "kind", 10), date: str(fd, "date", 20), amount: str(fd, "amount", 20), description: str(fd, "description", 400),
    category: str(fd, "category", 40), projectId: intOrNull(fd, "project_id"), note: str(fd, "note", 1000),
  };
}

const monthOf = (date: string | null) => (date && /^\d{4}-\d{2}/.test(date) ? date.slice(0, 7) : "");

/**
 * Catat baru. Dipanggil dari form di browser (lib/ui/PettyCreateForm.tsx), bukan sebagai action form biasa,
 * karena bukti diunggah setelah catatannya ada. Mengembalikan id + alamat tujuan; browser yang berpindah halaman.
 */
export async function createPettyEntry(fd: FormData): Promise<{ ok: true; id: number; url: string } | { ok: false; error: string }> {
  const user = await requireUser();
  const agency = str(fd, "agency", 40);
  if (!agency || !canAccess(user, agency)) return { ok: false, error: m("Divisi tidak valid.", "Invalid division.") };
  const input = inputFrom(fd);
  const r = createPetty(db(), agency, input, user.id);
  if (!r.ok) return r;
  const msg = input.kind === "isi" ? m("Pengisian kas dicatat.", "Cash top-up recorded.") : m("Pengeluaran dicatat.", "Expense recorded.");
  return { ok: true, id: r.id, url: `/petty-cash?bulan=${monthOf(input.date)}&ok=${encodeURIComponent(msg)}` };
}

async function gate(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  const e = id ? getPettyEntry(db(), id) : null;
  if (!e || !canAccess(user, e.agency)) redirect("/petty-cash");
  if (!mayEditPetty(user, e)) back(`/petty-cash/${e.id}`, "err", m("Hanya pencatat atau admin divisi yang dapat mengubah transaksi ini.", "Only the person who recorded it or a division admin can edit this transaction."));
  return e;
}

export async function updatePettyAction(fd: FormData) {
  const e = await gate(fd);
  const input = inputFrom(fd);
  const r = updatePetty(db(), e.id, input);
  if (!r.ok) back(`/petty-cash/${e.id}`, "err", r.error);
  back(`/petty-cash?bulan=${monthOf(input.date)}`, "ok", m("Transaksi disimpan.", "Transaction saved."));
}

export async function deletePettyAction(fd: FormData) {
  const e = await gate(fd);
  let r: { ok: true } | { ok: false; error: string };
  try {
    r = await deleteEntryWithReceipts(db(), objectStore(), e.id);
  } catch (err) {
    r = storeFailure(err);
  }
  if (!r.ok) back(`/petty-cash/${e.id}`, "err", r.error);
  back(`/petty-cash?bulan=${e.entry_date.slice(0, 7)}`, "ok", m("Transaksi dihapus.", "Transaction deleted."));
}

// ---------- Kategori dan divisi ----------

const NameInput = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), name: z.string().max(1000) }),
  z.object({ op: z.literal("rename"), code: z.string().max(60), name: z.string().max(1000) }),
  z.object({ op: z.literal("delete"), code: z.string().max(60) }),
]);
export type NameChange = z.infer<typeof NameInput>;
export type NameSaved = { ok: true; code: string } | { ok: false; error: string };

/** Tambah, ganti nama, atau hapus kategori. Halaman yang terbuka ikut diperbarui tanpa mengosongkan isian form. */
export async function savePettyCategory(input: NameChange): Promise<NameSaved> {
  const user = await requireUser();
  if (!mayEditCategories(user)) return { ok: false, error: m("Hanya admin yang dapat mengubah kategori.", "Only admins can change categories.") };
  const p = NameInput.safeParse(input);
  if (!p.success) return { ok: false, error: m("Isian kategori tidak valid.", "Invalid category input.") };
  const c = p.data;
  const r = c.op === "add" ? addCategory(db(), c.name, user.id) : c.op === "rename" ? renameCategory(db(), c.code, c.name, user.id) : deleteCategory(db(), c.code, user.id);
  if (r.ok) revalidatePath("/petty-cash", "layout");
  return r;
}

/** Tambah, ganti nama, atau hapus divisi yang hanya ada di kas kecil. */
export async function savePettyDivision(input: NameChange): Promise<NameSaved> {
  const user = await requireUser();
  if (!mayEditDivisions(user)) return { ok: false, error: m("Hanya super admin yang dapat mengubah divisi.", "Only super admins can change divisions.") };
  const p = NameInput.safeParse(input);
  if (!p.success) return { ok: false, error: m("Isian divisi tidak valid.", "Invalid division input.") };
  const c = p.data;
  const r = c.op === "add" ? addDivision(db(), c.name, user.id) : c.op === "rename" ? renameDivision(db(), c.code, c.name, user.id) : deleteDivision(db(), c.code);
  if (r.ok) revalidatePath("/petty-cash", "layout");
  return r;
}

// ---------- Bukti ----------
// Isi berkas tidak lewat action: browser mengirimnya langsung ke object storage (lihat lib/pettyReceipts.ts).
// Argumen datang dari browser, jadi diperlakukan sebagai input tak tepercaya.

type Fail = { ok: false; error: string; retry?: true };
const OFF = m("Penyimpanan belum aktif.", "Storage is not enabled.");

function storeFailure(e: unknown): Fail {
  if (!(e instanceof StoreError)) throw e;
  console.error("[petty]", e);
  return { ok: false, error: m("Penyimpanan tidak dapat dihubungi. Coba lagi nanti.", "Storage is unavailable. Try again later."), retry: true };
}

const ReceiptInput = z.object({ entryId: z.number().int().positive(), name: z.string().max(1000), mime: z.string().max(200), size: z.number() });

/** Boleh mengubah catatan ini? (sama dengan hak ubah catatannya). */
async function editable(entryId: number | undefined) {
  const user = await requireUser();
  const e = entryId ? getPettyEntry(db(), entryId) : null;
  return e && canAccess(user, e.agency) && mayEditPetty(user, e) ? { user, e } : null;
}

export async function requestReceipt(input: unknown): Promise<{ ok: true; id: number; put: PutTarget } | Fail> {
  const p = ReceiptInput.safeParse(input);
  const g = await editable(p.success ? p.data.entryId : undefined);
  if (!p.success || !g) return { ok: false, error: m("Transaksi tidak ditemukan.", "Transaction not found.") };
  const store = objectStore();
  if (!store) return { ok: false, error: OFF };
  after(() => sweepStaleReceipts(db(), store).catch((e) => console.error("[petty] sapuan gagal:", e)));
  try {
    return await beginReceipt(db(), store, { ...p.data, userId: g.user.id });
  } catch (e) {
    return storeFailure(e);
  }
}

export async function confirmReceipt(receiptId: unknown): Promise<{ ok: true } | Fail> {
  const id = typeof receiptId === "number" && Number.isSafeInteger(receiptId) && receiptId > 0 ? receiptId : null;
  const g = await editable(id ? receiptEntry(db(), id) : undefined);
  if (!id || !g) return { ok: false, error: m("Bukti tidak ditemukan.", "Receipt not found.") };
  const store = objectStore();
  if (!store) return { ok: false, error: OFF };
  try {
    return await finishReceipt(db(), store, id);
  } catch (e) {
    return storeFailure(e);
  }
}

export async function deleteReceiptAction(fd: FormData) {
  const id = intOrNull(fd, "receipt");
  const entryId = id ? receiptEntry(db(), id) : undefined;
  const g = await editable(entryId);
  if (!id || !g) redirect("/petty-cash");
  const store = objectStore();
  let r: { ok: true } | Fail = store ? { ok: true } : { ok: false, error: OFF };
  if (store) {
    try {
      await removeReceipt(db(), store, id);
    } catch (e) {
      r = storeFailure(e);
    }
  }
  if (!r.ok) back(`/petty-cash/${g.e.id}`, "err", r.error);
  back(`/petty-cash/${g.e.id}`, "ok", m("Bukti dihapus.", "Receipt deleted."));
}

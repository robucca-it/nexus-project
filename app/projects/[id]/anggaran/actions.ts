"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import {
  addRabSection, deletePurchase, deleteRabItem, deleteRabSection, savePurchase, saveRabSection,
  type RabRowInput,
} from "@/lib/budget";
import { db } from "@/lib/db";
import { intOrNull, str } from "@/lib/util";
import { m, plural } from "@/lib/i18n";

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

const rowFrom = (fd: FormData, key: string | number): RabRowInput => ({
  description: str(fd, `d_${key}`, 400), unit: str(fd, `u_${key}`, 40), qty: str(fd, `q_${key}`, 40), price: str(fd, `p_${key}`, 40),
});

// ---------- RAB ----------

export async function addSection(fd: FormData) {
  const { p, path } = await gate(fd);
  const r = addRabSection(db(), p.id, str(fd, "name", 200));
  if (!r.ok) back(path, "err", r.error);
  back(path, "ok", m("Kelompok ditambahkan.", "Section added."), { at: `s${r.id}` });
}

export async function saveSection(fd: FormData) {
  const { p, path } = await gate(fd);
  const sectionId = intOrNull(fd, "section_id");
  if (!sectionId) back(path, "err", m("Kelompok tidak ditemukan.", "Section not found."));
  // Id baris diambil dari nama kolom form; lib hanya memakai id yang memang milik kelompok ini.
  const rows = new Map<number, RabRowInput & { was: string | null }>();
  for (const key of fd.keys()) {
    const m = /^d_(\d{1,15})$/.exec(key);
    if (m) rows.set(Number(m[1]), { ...rowFrom(fd, m[1]), was: str(fd, `w_${m[1]}`, 1000) });
  }
  const r = saveRabSection(db(), p.id, sectionId, { name: str(fd, "name", 200), rows, add: rowFrom(fd, "new") });
  if (!r.ok) back(path, "err", r.error);
  const at = `s${sectionId}`;
  const done = [r.changed ? m(`${r.changed} perubahan disimpan`, `${r.changed} ${plural(r.changed, "change")} saved`) : "", r.added ? m("1 baris ditambahkan", "1 line added") : ""].filter(Boolean).join(", ");
  if (r.rejected.length) back(path, "err", m(`${done ? `${done}, tetapi ` : ""}${r.rejected.length} baris TIDAK disimpan: ${r.rejected.slice(0, 5).join("; ")}${r.rejected.length > 5 ? "; dan lainnya" : ""}.`, `${done ? `${done}, but ` : ""}${r.rejected.length} lines were NOT saved: ${r.rejected.slice(0, 5).join("; ")}${r.rejected.length > 5 ? "; and more" : ""}.`), { at });
  back(path, "ok", done ? `${done[0].toUpperCase()}${done.slice(1)}.` : m("Tidak ada perubahan.", "No changes."), { at });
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
  back(path, ok ? "ok" : "err", ok ? m("Baris dihapus.", "Line deleted.") : m("Baris tidak ditemukan.", "Line not found."), { at: sectionId ? `s${sectionId}` : undefined });
}

export async function removeSection(fd: FormData) {
  const { p, path } = await gate(fd);
  const ok = deleteRabSection(db(), p.id, intOrNull(fd, "section_id") ?? 0);
  back(path, ok ? "ok" : "err", ok ? m("Kelompok dihapus.", "Section deleted.") : m("Kelompok tidak ditemukan.", "Section not found."));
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
  back(path, "ok", id ? m("Pembelian disimpan.", "Purchase saved.") : m("Pembelian ditambahkan.", "Purchase added."), { tab: "pembelian" });
}

export async function removePurchase(fd: FormData) {
  const { p, path } = await gate(fd);
  const ok = deletePurchase(db(), p.id, intOrNull(fd, "id") ?? 0);
  back(path, ok ? "ok" : "err", ok ? m("Pembelian dihapus.", "Purchase deleted.") : m("Pembelian tidak ditemukan.", "Purchase not found."), { tab: "pembelian" });
}

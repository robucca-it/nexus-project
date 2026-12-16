"use server";

import { redirect } from "next/navigation";
import { requireUser, type SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  approveRevision,
  createBrand,
  createEntry,
  proposeRevision,
  rejectRevision,
  setBrandArchived,
  setEntryArchived,
  setProjectBrand,
  updateBrand,
  type Actor,
} from "@/lib/brands";
import { intOrNull, str } from "@/lib/util";

// Semua pemeriksaan hak ada di lib/brands.ts (dipanggil dengan pelaku dari sesi), jadi action di sini
// hanya membaca form dan mengarahkan kembali dengan pesan. Alamat kembali dibentuk dari id angka,
// bukan dari input bebas, supaya tidak bisa dipakai untuk mengalihkan ke situs lain.

const actor = (u: SessionUser): Actor => ({ id: u.id, agency: u.agency, role: u.role });

function back(path: string, kind: "ok" | "err", msg: string): never {
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}${kind}=${encodeURIComponent(msg)}`);
}

const brandPath = (id: number | null, tab?: string) => (id ? `/brands/${id}${tab ? `?tab=${tab}` : ""}` : "/brands");
const entryPath = (brandId: number | null, entryId: number | null) => (brandId && entryId ? `/brands/${brandId}/kartu/${entryId}` : brandPath(brandId));

/** Tab asal yang sah untuk kembali setelah action; selain ini kembali ke Ringkasan. */
function tabOf(fd: FormData): string | undefined {
  const t = str(fd, "tab", 20);
  return t && ["pengetahuan", "usulan", "proyek", "pengaturan"].includes(t) ? t : undefined;
}

function revisionInput(fd: FormData) {
  return {
    title: str(fd, "title", 400),
    body: str(fd, "body", 9000),
    sourceKind: str(fd, "source_kind", 20),
    sourceRef: str(fd, "source_ref", 600),
    note: str(fd, "note", 1200),
  };
}

export async function createBrandAction(fd: FormData) {
  const u = await requireUser();
  const r = createBrand(db(), actor(u), { name: str(fd, "name", 200), agency: str(fd, "agency", 5), clientId: intOrNull(fd, "client_id") });
  if (!r.ok) back("/brands", "err", r.error);
  back(brandPath(r.id), "ok", "Brand dibuat. Mulai isi pengetahuannya di tab Pengetahuan.");
}

export async function updateBrandAction(fd: FormData) {
  const u = await requireUser();
  const id = intOrNull(fd, "brand_id");
  const r = updateBrand(db(), actor(u), id ?? 0, { name: str(fd, "name", 200), clientId: intOrNull(fd, "client_id") });
  back(brandPath(id, "pengaturan"), r.ok ? "ok" : "err", r.ok ? "Tersimpan." : r.error);
}

export async function archiveBrandAction(fd: FormData) {
  const u = await requireUser();
  const id = intOrNull(fd, "brand_id");
  const archived = fd.get("archived") === "1";
  const r = setBrandArchived(db(), actor(u), id ?? 0, archived);
  back(brandPath(id, "pengaturan"), r.ok ? "ok" : "err", r.ok ? (archived ? "Brand diarsipkan. AI tidak lagi membacanya." : "Brand aktif lagi.") : r.error);
}

export async function createEntryAction(fd: FormData) {
  const u = await requireUser();
  const brandId = intOrNull(fd, "brand_id");
  const r = createEntry(db(), actor(u), brandId ?? 0, str(fd, "category", 40), revisionInput(fd));
  if (!r.ok) back(brandPath(brandId, "pengetahuan"), "err", r.error);
  back(brandPath(brandId, "pengetahuan"), "ok", "Kartu disimpan sebagai draf. Belum dipakai AI sampai disetujui admin.");
}

export async function proposeRevisionAction(fd: FormData) {
  const u = await requireUser();
  const brandId = intOrNull(fd, "brand_id");
  const entryId = intOrNull(fd, "entry_id");
  const r = proposeRevision(db(), actor(u), entryId ?? 0, intOrNull(fd, "base_revision_id"), revisionInput(fd));
  back(entryPath(brandId, entryId), r.ok ? "ok" : "err", r.ok ? "Perubahan disimpan dan menunggu persetujuan. Versi resmi tetap dipakai AI sampai itu." : r.error);
}

/** Setujui atau tolak; dipakai dari antrean Usulan memori dan dari halaman kartu. */
export async function decideRevisionAction(fd: FormData) {
  const u = await requireUser();
  const brandId = intOrNull(fd, "brand_id");
  const entryId = intOrNull(fd, "entry_id");
  const id = intOrNull(fd, "revision_id") ?? 0;
  const approve = fd.get("decision") === "setujui";
  const r = approve ? approveRevision(db(), actor(u), id) : rejectRevision(db(), actor(u), id);
  const path = fd.get("from") === "kartu" ? entryPath(brandId, entryId) : brandPath(brandId, "usulan");
  back(path, r.ok ? "ok" : "err", r.ok ? (approve ? "Disetujui. Versi ini sekarang resmi dan dipakai AI." : "Ditolak.") : r.error);
}

export async function archiveEntryAction(fd: FormData) {
  const u = await requireUser();
  const brandId = intOrNull(fd, "brand_id");
  const entryId = intOrNull(fd, "entry_id");
  const archived = fd.get("archived") === "1";
  const r = setEntryArchived(db(), actor(u), entryId ?? 0, archived);
  back(entryPath(brandId, entryId), r.ok ? "ok" : "err", r.ok ? (archived ? "Kartu diarsipkan. AI tidak lagi membacanya." : "Kartu aktif lagi.") : r.error);
}

/** Hubungkan atau lepaskan proyek. Dipakai dari halaman proyek (from=proyek) dan tab Proyek di brand. */
export async function setProjectBrandAction(fd: FormData) {
  const u = await requireUser();
  const projectId = intOrNull(fd, "project_id");
  const brandId = intOrNull(fd, "brand_id");
  const r = setProjectBrand(db(), actor(u), projectId ?? 0, brandId);
  if (fd.get("from") === "brand") {
    const fromBrand = intOrNull(fd, "from_brand_id");
    back(brandPath(fromBrand, tabOf(fd) ?? "proyek"), r.ok ? "ok" : "err", r.ok ? "Tersimpan." : r.error);
  }
  back(projectId ? `/projects/${projectId}` : "/projects", r.ok ? "ok" : "err", r.ok ? (brandId ? "Proyek terhubung ke brand." : "Brand dilepas dari proyek.") : r.error);
}

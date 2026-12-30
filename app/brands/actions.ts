"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser, type SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  approveRevision,
  createBrand,
  createEntry,
  listEntries,
  proposeRevision,
  rejectRevision,
  setBrandArchived,
  setEntryArchived,
  setProjectBrand,
  updateBrand,
  type Actor,
} from "@/lib/brands";
import { intOrNull, str } from "@/lib/util";
import type { CardState } from "./CardForm";
import { m } from "@/lib/i18n";

// Semua pemeriksaan hak ada di lib/brands.ts (dipanggil dengan pelaku dari sesi), jadi action di sini
// hanya membaca form dan mengarahkan kembali dengan pesan. Alamat kembali dibentuk dari id angka,
// bukan dari input bebas, supaya tidak bisa dipakai untuk mengalihkan ke situs lain.

const actor = (u: SessionUser): Actor => ({ id: u.id, agency: u.agency, role: u.role });

function back(path: string, kind: "ok" | "err", msg: string): never {
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}${kind}=${encodeURIComponent(msg)}`);
}

const brandPath = (id: number | null, query?: string) => (id ? `/brands/${id}${query ? `?${query}` : ""}` : "/brands");
const entryPath = (brandId: number | null, entryId: number | null) => (brandId && entryId ? `/brands/${brandId}/kartu/${entryId}` : brandPath(brandId));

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
  if (!r.ok) back("/brands?baru=1", "err", r.error);
  back(brandPath(r.id), "ok", m("Brand dibuat.", "Brand created."));
}

export async function updateBrandAction(fd: FormData) {
  const u = await requireUser();
  const id = intOrNull(fd, "brand_id");
  const r = updateBrand(db(), actor(u), id ?? 0, { name: str(fd, "name", 200), clientId: intOrNull(fd, "client_id") });
  back(brandPath(id, r.ok ? undefined : "edit=1"), r.ok ? "ok" : "err", r.ok ? m("Tersimpan.", "Saved.") : r.error);
}

export async function archiveBrandAction(fd: FormData) {
  const u = await requireUser();
  const id = intOrNull(fd, "brand_id");
  const archived = fd.get("archived") === "1";
  const r = setBrandArchived(db(), actor(u), id ?? 0, archived);
  back(brandPath(id), r.ok ? "ok" : "err", r.ok ? (archived ? m("Brand diarsipkan.", "Brand archived.") : m("Brand diaktifkan kembali.", "Brand reactivated.")) : r.error);
}

/**
 * Simpan kartu: baru (tanpa entry_id) atau perubahan. mode "resmi" = langsung resmi, hanya admin
 * divisi (dicek di lib/brands.ts). Bila gagal, ketikan dikembalikan ke form; bila bentrok dengan
 * suntingan orang lain, versi terbarunya ikut supaya bisa dibandingkan sebelum disimpan lagi.
 */
export async function saveCardAction(prev: CardState, fd: FormData): Promise<CardState> {
  const u = await requireUser();
  const conn = db();
  const brandId = intOrNull(fd, "brand_id");
  const entryId = intOrNull(fd, "entry_id");
  const official = fd.get("mode") === "resmi";
  const r = entryId
    ? proposeRevision(conn, actor(u), entryId, intOrNull(fd, "base_revision_id"), revisionInput(fd), official)
    : createEntry(conn, actor(u), brandId ?? 0, str(fd, "category", 40), revisionInput(fd), official);
  if (r.ok) {
    revalidatePath("/", "layout"); // tanda jumlah di sidebar
    back(entryId ? entryPath(brandId, entryId) : brandPath(brandId), "ok", official ? m("Tersimpan dan terverifikasi.", "Saved and verified.") : m("Tersimpan, menunggu persetujuan.", "Saved. Pending approval."));
  }
  const text = (k: string) => { const v = fd.get(k); return typeof v === "string" ? v : ""; };
  const head = "conflict" in r && brandId ? listEntries(conn, actor(u), brandId).find((e) => e.id === entryId)?.head : undefined;
  return {
    n: (prev?.n ?? 0) + 1,
    error: r.error,
    values: { title: text("title"), body: text("body"), source_kind: text("source_kind") || "manual", source_ref: text("source_ref"), note: text("note") },
    latest: head ? { id: head.id, title: head.title, body: head.body, by: `${head.author ?? m("akun dihapus", "deleted account")}, ${head.created_at}` } : null,
  };
}

/** Setujui atau tolak; dipakai dari halaman Persetujuan dan halaman kartu. */
export async function decideRevisionAction(fd: FormData) {
  const u = await requireUser();
  const brandId = intOrNull(fd, "brand_id");
  const entryId = intOrNull(fd, "entry_id");
  const id = intOrNull(fd, "revision_id") ?? 0;
  const approve = fd.get("decision") === "setujui";
  const r = approve ? approveRevision(db(), actor(u), id) : rejectRevision(db(), actor(u), id);
  const path = fd.get("from") === "kartu" ? entryPath(brandId, entryId) : "/persetujuan";
  revalidatePath("/", "layout"); // tanda jumlah di sidebar
  back(path, r.ok ? "ok" : "err", r.ok ? (approve ? m("Disetujui dan terverifikasi.", "Approved and verified.") : m("Ditolak.", "Rejected.")) : r.error);
}

export async function archiveEntryAction(fd: FormData) {
  const u = await requireUser();
  const brandId = intOrNull(fd, "brand_id");
  const entryId = intOrNull(fd, "entry_id");
  const archived = fd.get("archived") === "1";
  const r = setEntryArchived(db(), actor(u), entryId ?? 0, archived);
  back(entryPath(brandId, entryId), r.ok ? "ok" : "err", r.ok ? (archived ? m("Kartu diarsipkan.", "Card archived.") : m("Kartu diaktifkan kembali.", "Card reactivated.")) : r.error);
}

/** Hubungkan atau lepaskan proyek. Dipakai dari halaman proyek (from=proyek) dan tab Proyek di brand. */
export async function setProjectBrandAction(fd: FormData) {
  const u = await requireUser();
  const projectId = intOrNull(fd, "project_id");
  const brandId = intOrNull(fd, "brand_id");
  const r = setProjectBrand(db(), actor(u), projectId ?? 0, brandId);
  if (fd.get("from") === "brand") {
    const fromBrand = intOrNull(fd, "from_brand_id");
    back(brandPath(fromBrand, "tab=proyek"), r.ok ? "ok" : "err", r.ok ? m("Tersimpan.", "Saved.") : r.error);
  }
  back(projectId ? `/projects/${projectId}` : "/projects", r.ok ? "ok" : "err", r.ok ? (brandId ? m("Proyek terhubung.", "Project linked.") : m("Proyek dilepas.", "Project unlinked.")) : r.error);
}

"use server";

import { redirect } from "next/navigation";
import { requireUser, type SessionUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { AGENCIES, isKey, type Agency } from "@/lib/config";
import { db } from "@/lib/db";
import {
  createInvoice, createInvoiceLink, deleteInvoice, mayEditProfile, revokeInvoiceLink, saveProfile, setInvoicePhotos, setInvoiceStatus,
  updateInvoice, type InvoiceInput,
} from "@/lib/invoices";
import { intOrNull, str } from "@/lib/util";
import { m, plural } from "@/lib/i18n";

// Invoice: semua anggota divisi (dan super admin) boleh membuat, mengubah, dan mengirim invoice divisinya,
// sama seperti anggaran. Profil divisi (rekening, kontak) hanya admin divisi atau super admin.

function back(path: string, kind: "ok" | "err", msg: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg)}`);
}

async function gate(fd: FormData): Promise<{ user: SessionUser; id: number; path: string }> {
  const user = await requireUser();
  const id = intOrNull(fd, "id");
  const agency = id ? (db().prepare("SELECT agency FROM invoices WHERE id=?").pluck().get(id) as string | undefined) : undefined;
  if (!id || !agency || !canAccess(user, agency)) redirect("/invoice");
  return { user, id, path: `/invoice/${id}` };
}

function inputFrom(fd: FormData): Omit<InvoiceInput, "agency"> {
  const all = (k: string) => fd.getAll(k).map((v) => (typeof v === "string" ? v.slice(0, 400) : null));
  const d = all("d"), u = all("u"), q = all("q"), p = all("p");
  return {
    seq: str(fd, "seq", 10), projectId: intOrNull(fd, "project_id"), billedTo: str(fd, "billed_to", 300), subject: str(fd, "subject", 300),
    issueDate: str(fd, "issue_date", 20), dueDate: str(fd, "due_date", 20), note: str(fd, "note", 2000),
    discount: str(fd, "discount", 20), taxPct: str(fd, "tax", 10), paid: str(fd, "paid", 20),
    items: d.slice(0, 200).map((desc, n) => ({ description: desc, unit: u[n] ?? null, qty: q[n] ?? null, price: p[n] ?? null })),
  };
}

export async function createInvoiceAction(fd: FormData) {
  const user = await requireUser();
  const agency = str(fd, "agency", 5);
  if (!isKey(AGENCIES, agency) || !canAccess(user, agency)) redirect("/invoice");
  const r = createInvoice(db(), { ...inputFrom(fd), agency: agency as Agency }, user.id);
  if (!r.ok) back(`/invoice/baru?divisi=${agency}`, "err", r.error);
  back(`/invoice/${r.id}`, "ok", m("Invoice dibuat.", "Invoice created."));
}

export async function updateInvoiceAction(fd: FormData) {
  const { id, path } = await gate(fd);
  const r = updateInvoice(db(), id, inputFrom(fd));
  if (!r.ok) back(`${path}/edit`, "err", r.error);
  back(path, "ok", m("Invoice disimpan.", "Invoice saved."));
}

export async function statusAction(fd: FormData) {
  const { id, path } = await gate(fd);
  const ok = setInvoiceStatus(db(), id, str(fd, "status", 20));
  back(path, ok ? "ok" : "err", ok ? m("Status diperbarui.", "Status updated.") : m("Status tidak valid.", "Invalid status."));
}

export async function linkAction(fd: FormData) {
  const { id, path } = await gate(fd);
  const conn = db();
  // Link klien hanya untuk invoice yang siap dikirim; draf otomatis jadi "Terkirim".
  const st = conn.prepare("SELECT status FROM invoices WHERE id=?").pluck().get(id) as string;
  if (st === "batal") back(path, "err", m("Invoice yang dibatalkan tidak dapat dikirim.", "A void invoice cannot be sent."));
  if (st === "draf") setInvoiceStatus(conn, id, "terkirim");
  createInvoiceLink(conn, id);
  back(path, "ok", st === "draf" ? m("Tautan klien siap. Status diubah menjadi Terkirim.", "Client link ready. Status changed to Sent.") : m("Tautan klien siap.", "Client link ready."));
}

export async function revokeLinkAction(fd: FormData) {
  const { id, path } = await gate(fd);
  const ok = revokeInvoiceLink(db(), id);
  back(path, ok ? "ok" : "err", ok ? m("Tautan dicabut.", "Link revoked.") : m("Belum ada tautan.", "No link yet."));
}

export async function photosAction(fd: FormData) {
  const { id, path } = await gate(fd);
  const ids = fd.getAll("photo").map((v) => Number(v)).filter((n) => Number.isSafeInteger(n) && n > 0);
  const r = setInvoicePhotos(db(), id, ids);
  back(path, r.ok ? "ok" : "err", r.ok ? m(`${r.n} foto dokumentasi tersimpan.`, `${r.n} ${plural(r.n, "documentation photo")} saved.`) : r.error);
}

export async function deleteInvoiceAction(fd: FormData) {
  const { id, path } = await gate(fd);
  const r = deleteInvoice(db(), id);
  if (!r.ok) back(path, "err", r.error);
  back("/invoice", "ok", m("Invoice dihapus.", "Invoice deleted."));
}

export async function profileAction(fd: FormData) {
  const user = await requireUser();
  const agency = str(fd, "agency", 5);
  if (!isKey(AGENCIES, agency) || !mayEditProfile(user, agency as Agency)) redirect("/invoice");
  const f = (k: string) => str(fd, k, 300);
  saveProfile(db(), agency as Agency, { bank: f("bank"), account_no: f("account_no"), account_name: f("account_name"), phone: f("phone"), email: f("email"), address: f("address"), signer: f("signer") }, user.id);
  back("/invoice/pengaturan", "ok", m(`Profil ${AGENCIES[agency as Agency]} disimpan.`, `${AGENCIES[agency as Agency]} profile saved.`));
}

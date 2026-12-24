import "server-only";
import type { DB } from "@/lib/db";
import type { Agency } from "@/lib/config";
import { projectLabel } from "@/lib/projectNames";
import { qtyInput } from "@/lib/budget";
import { listProfiles, profileLabel, taxPctInput, type Invoice } from "@/lib/invoices";
import type { FormProfile, FormProject, FormValues } from "@/lib/ui/InvoiceForm";

/** Proyek divisi ini untuk pilihan di form invoice (terbaru dulu). */
export function projectOptions(conn: DB, agency: Agency): FormProject[] {
  return (conn.prepare("SELECT p.id, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.agency=? ORDER BY p.code DESC LIMIT 300")
    .all(agency) as { id: number; title: string; client: string }[])
    .map((p) => ({ id: p.id, label: projectLabel(p), client: p.client }));
}

/** Rekening & kontak divisi ini untuk pilihan di form invoice (utama dulu). */
export function profileOptions(conn: DB, agency: Agency): FormProfile[] {
  return listProfiles(conn, agency).map((p) => ({ id: p.id, label: profileLabel(p) }));
}

export function valuesOf(inv: Invoice): FormValues {
  return {
    seq: String(inv.seq), project_id: inv.project_id ? String(inv.project_id) : "", profile_id: inv.profile_id ? String(inv.profile_id) : "", billed_to: inv.billed_to, subject: inv.subject,
    issue_date: inv.issue_date, due_date: inv.due_date ?? "", note: inv.note ?? "",
    discount: inv.discount ? String(inv.discount) : "", tax: taxPctInput(inv.tax_bp), paid: inv.paid ? String(inv.paid) : "",
    rows: inv.items.map((i) => ({ d: i.description, u: i.unit ?? "", q: qtyInput(i.qty_milli), p: String(i.unit_price) })),
  };
}

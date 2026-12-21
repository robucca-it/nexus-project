import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { getInvoice } from "@/lib/invoices";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { PageHeader } from "@/lib/ui/Page";
import { InvoiceForm } from "@/lib/ui/InvoiceForm";
import { updateInvoiceAction } from "../../actions";
import { projectOptions, valuesOf } from "../../shared";

export const metadata = { title: "Edit invoice · Narta Dev" };

export default async function EditInvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const conn = db();
  const inv = getInvoice(conn, Number((await params).id));
  if (!inv || !canAccess(user, inv.agency)) notFound();
  return (
    <>
      <PageHeader back={{ href: `/invoice/${inv.id}`, label: inv.no }} title={`Edit ${inv.no}`} />
      <Flash searchParams={searchParams} />
      <InvoiceForm action={updateInvoiceAction} hidden={{ id: String(inv.id) }} projects={projectOptions(conn, inv.agency)} submitText="Simpan" values={valuesOf(inv)} />
    </>
  );
}

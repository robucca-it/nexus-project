import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { AGENCIES, AGENCY_CODES, isKey, type Agency } from "@/lib/config";
import { db } from "@/lib/db";
import { getProfile, invoiceNo, nextInvoiceSeq, profileReady } from "@/lib/invoices";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { PageHeader } from "@/lib/ui/Page";
import { InvoiceForm } from "@/lib/ui/InvoiceForm";
import { todayWIB } from "@/lib/util";
import { createInvoiceAction } from "../actions";
import { profileOptions, projectOptions } from "../shared";
import { getT, pageTitle } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

export const generateMetadata = pageTitle(m("Invoice baru", "New invoice"));

export default async function NewInvoicePage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const sp = await searchParams;
  const mine = AGENCY_CODES.filter((a) => canAccess(user, a));
  const agency = (isKey(AGENCIES, sp.divisi) && mine.includes(sp.divisi) ? sp.divisi : mine[0]) as Agency | undefined;
  if (!agency) redirect("/invoice");
  const conn = db();
  const projects = projectOptions(conn, agency);
  const profiles = profileOptions(conn, agency);
  const pre = typeof sp.proyek === "string" ? projects.find((p) => String(p.id) === sp.proyek) : undefined;
  const today = todayWIB();
  const seq = nextInvoiceSeq(conn, agency, Number(today.slice(0, 4)));
  return (
    <>
      <PageHeader back={{ href: "/invoice", label: t("Invoice", "Invoices") }} title={`Invoice ${AGENCIES[agency]}`} sub={t(`Nomor berikutnya ${invoiceNo(seq, Number(today.slice(0, 4)))}`, `Next number: ${invoiceNo(seq, Number(today.slice(0, 4)))}`)} />
      <Flash searchParams={searchParams} />
      {!profileReady(getProfile(conn, agency)) && (
        <div className="alert err">{t("Rekening ", "Bank details for ")}{AGENCIES[agency]}{t(" belum diisi. ", " are not set. ")}<Link href="/invoice/pengaturan">{t("Lengkapi rekening", "Add bank details")}</Link></div>
      )}
      <InvoiceForm
        action={createInvoiceAction}
        hidden={{ agency }}
        projects={projects}
        profiles={profiles}
        submitText={t("Buat invoice", "Create invoice")}
        values={{ seq: String(seq), project_id: pre ? String(pre.id) : "", profile_id: profiles[0] ? String(profiles[0].id) : "", billed_to: pre?.client ?? "", subject: "", issue_date: today, due_date: "", note: "", discount: "", tax: "", paid: "", rows: [] }}
      />
    </>
  );
}

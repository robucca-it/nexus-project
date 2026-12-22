import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { AGENCIES, AGENCY_CODES } from "@/lib/config";
import { db } from "@/lib/db";
import { getProfile, mayEditProfile } from "@/lib/invoices";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { profileAction } from "../actions";
import { getT, pageTitle } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

export const generateMetadata = pageTitle(m("Rekening & kontak", "Bank & contact details"));

// Data ini tercetak di setiap invoice divisinya. Disimpan di database (bukan di kode) karena repo publik.
export default async function InvoiceSettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const mine = AGENCY_CODES.filter((a) => mayEditProfile(user, a));
  if (mine.length === 0) redirect("/invoice");
  const conn = db();
  return (
    <>
      <PageHeader back={{ href: "/invoice", label: t("Invoice", "Invoices") }} title={t("Rekening & kontak", "Bank & contact details")} />
      <Flash searchParams={searchParams} />
      <div className={mine.length > 1 ? "grid2" : undefined}>
        {mine.map((a) => {
          const p = getProfile(conn, a);
          const f = (k: keyof typeof p, label: string, type = "text") => (
            <div><label htmlFor={`${a}-${k}`}>{label}</label><input id={`${a}-${k}`} name={k} type={type} defaultValue={p[k]} maxLength={k === "address" ? 300 : 120} /></div>
          );
          return (
            <form key={a} action={profileAction} className="panel" style={{ marginBottom: 0 }}>
              <input type="hidden" name="agency" value={a} />
              <h2>{AGENCIES[a]}</h2>
              {f("bank", "Bank")}
              <div className="grid2">{f("account_no", t("Nomor rekening", "Account number"))}{f("account_name", t("Nama pemilik rekening", "Account holder"))}</div>
              <div className="grid2">{f("phone", t("Telepon", "Phone"))}{f("email", "Email", "email")}</div>
              {f("address", t("Alamat (catatan kaki invoice)", "Address (invoice footer)"))}
              {f("signer", t("Penanda tangan", "Signatory"))}
              <div className="actions"><Submit pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit></div>
            </form>
          );
        })}
      </div>
    </>
  );
}

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { AGENCIES, AGENCY_CODES, type Agency } from "@/lib/config";
import { db } from "@/lib/db";
import { listProfiles, mayEditProfile, profileLabel, type SavedProfile } from "@/lib/invoices";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { deleteProfileAction, mainProfileAction, profileAction } from "../actions";
import { getT, pageTitle } from "@/lib/i18nServer";
import { m, plural, type T } from "@/lib/i18n";

export const generateMetadata = pageTitle(m("Rekening & kontak", "Bank & contact details"));

// Data ini tercetak di invoice divisinya. Disimpan di database (bukan di kode) karena repo publik.
// Tiap divisi boleh punya banyak rekening; yang utama terpilih otomatis di invoice baru.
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
      <div className={mine.length > 1 ? "grid2 ip" : "ip"}>
        {mine.map((a) => {
          const all = listProfiles(conn, a);
          return (
            <section key={a} aria-labelledby={`ip-${a}`}>
              <h2 id={`ip-${a}`}>{AGENCIES[a]}</h2>
              {all.map((p) => (
                <details key={p.id} className="disc chev" open={all.length === 1}>
                  <summary><Icon name="chevron" /><span className="ip-n">{profileLabel(p)}</span>{!!p.is_main && all.length > 1 && <span className="tag">{t("Utama", "Default")}</span>}</summary>
                  <div className="disc-b">
                    <ProfileForm t={t} agency={a} p={p} />
                    {all.length > 1 && !p.is_main && (
                      <div className="actions">
                        <form action={mainProfileAction}><Ids agency={a} id={p.id} /><Submit className="small ghost" pendingText={t("Menyimpan…", "Saving…")}>{t("Jadikan utama", "Set as default")}</Submit></form>
                        {p.used > 0 ? <span className="muted">{t(`Digunakan di ${p.used} invoice`, `Used on ${plural(p.used, "invoice")}`)}</span> : (
                          <form action={deleteProfileAction}><Ids agency={a} id={p.id} />
                            <Submit className="small danger" pendingText={t("Menghapus…", "Deleting…")} confirmText={t(`Hapus ${profileLabel(p)}? Tindakan ini tidak dapat dibatalkan.`, `Delete ${profileLabel(p)}? This cannot be undone.`)}><Icon name="trash" />{t("Hapus", "Delete")}</Submit>
                          </form>
                        )}
                      </div>
                    )}
                  </div>
                </details>
              ))}
              {/* key: form tambah menutup dan kosong lagi setelah rekening baru tersimpan. */}
              <details key={`baru${all.length}`} className="disc" open={all.length === 0}>
                <summary><Icon name="plus" />{t("Tambah rekening & kontak", "Add bank & contact details")}</summary>
                <div className="disc-b"><ProfileForm t={t} agency={a} /></div>
              </details>
            </section>
          );
        })}
      </div>
    </>
  );
}

function Ids({ agency, id }: { agency: Agency; id?: number }) {
  return <><input type="hidden" name="agency" value={agency} />{id !== undefined && <input type="hidden" name="profile_id" value={id} />}</>;
}

function ProfileForm({ t, agency, p }: { t: T; agency: Agency; p?: SavedProfile }) {
  const uid = p ? String(p.id) : `baru-${agency}`;
  const f = (k: "bank" | "account_no" | "account_name" | "phone" | "email" | "address" | "signer", label: string, o: { type?: string; required?: boolean } = {}) => (
    <div><label htmlFor={`${uid}-${k}`}>{label}</label><input id={`${uid}-${k}`} name={k} type={o.type ?? "text"} required={o.required} defaultValue={p?.[k]} maxLength={k === "address" ? 300 : 120} /></div>
  );
  return (
    <form action={profileAction}>
      <Ids agency={agency} id={p?.id} />
      {f("bank", "Bank", { required: true })}
      <div className="grid2">{f("account_no", t("Nomor rekening", "Account number"), { required: true })}{f("account_name", t("Nama pemilik rekening", "Account holder"), { required: true })}</div>
      <div className="grid2">{f("phone", t("Telepon", "Phone"))}{f("email", "Email", { type: "email" })}</div>
      {f("address", t("Alamat (catatan kaki invoice)", "Address (invoice footer)"))}
      {f("signer", t("Penanda tangan", "Signatory"))}
      <div className="actions"><Submit pendingText={t("Menyimpan…", "Saving…")}>{p ? t("Simpan", "Save") : t("Tambah", "Add")}</Submit></div>
    </form>
  );
}

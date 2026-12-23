import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { brandOptionsFor } from "@/lib/brands";
import { AGENCIES, LEAD_STATUSES, PROJECT_KINDS, isKey } from "@/lib/config";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { PageHeader, StatusTag } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { convertLead, updateLead } from "../../actions";
import { getT } from "@/lib/i18nServer";

type Lead = {
  id: number; agency: string | null; client_name: string; contact_name: string | null; phone: string | null;
  city: string | null; summary: string | null; services: string | null; budget_text: string | null;
  deadline_text: string | null; missing_info: string | null; raw_text: string | null; status: string;
  ai_extracted: number; project_id: number | null;
};

export default async function LeadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const { id } = await params;
  const l = db().prepare("SELECT * FROM leads WHERE id=?").get(Number(id)) as Lead | undefined;
  if (!l || !canAccess(user, l.agency, true)) notFound();
  const brands = isKey(AGENCIES, l.agency) ? brandOptionsFor(db(), user, l.agency) : [];
  return (
    <>
      <PageHeader back={{ href: "/leads", label: t("Prospek & brief", "Leads & briefs") }} title={l.client_name}
        sub={<><StatusTag status={l.status} label={t(isKey(LEAD_STATUSES, l.status) ? LEAD_STATUSES[l.status] : l.status)} />{l.ai_extracted ? <span className="tag ai">{t("diisi oleh AI, perlu diperiksa", "filled in by AI, needs review")}</span> : null}</>} />
      <Flash searchParams={searchParams} />
      <div className="grid2">
        <form className="panel" action={updateLead} key={`${l.status}|${l.agency}`}>
          <input type="hidden" name="id" value={l.id} />
          <label htmlFor="l-client_name">{t("Nama klien / brand", "Client / brand name")}</label><input id="l-client_name" name="client_name" defaultValue={l.client_name} required />
          <div className="grid2">
            <div className="w6"><label htmlFor="l-agency">{t("Divisi", "Division")}</label>
              <select id="l-agency" name="agency" defaultValue={l.agency ?? ""}><option value="">{t("Belum ditentukan", "Not set")}</option><option value="NRT">Studio Narta</option><option value="WPB">WP Build</option></select></div>
            <div className="w6"><label htmlFor="l-status">Status</label>
              <select id="l-status" name="status" defaultValue={l.status}>{Object.entries(LEAD_STATUSES).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></div>
            <div className="w5"><label htmlFor="l-contact_name">{t("Kontak", "Contact")}</label><input id="l-contact_name" name="contact_name" defaultValue={l.contact_name ?? ""} /></div>
            <div className="w7"><label htmlFor="l-phone">{t("Nomor WhatsApp", "WhatsApp number")}</label><input id="l-phone" name="phone" defaultValue={l.phone ?? ""} /></div>
            <div className="w5"><label htmlFor="l-city">{t("Kota", "City")}</label><input id="l-city" name="city" defaultValue={l.city ?? ""} /></div>
            <div className="w7"><label htmlFor="l-services">{t("Layanan", "Services")}</label><input id="l-services" name="services" defaultValue={l.services ?? ""} /></div>
            <div><label htmlFor="l-budget_text">{t("Anggaran (menurut klien)", "Budget (as stated by client)")}</label><input id="l-budget_text" name="budget_text" defaultValue={l.budget_text ?? ""} /></div>
            <div><label htmlFor="l-deadline_text">{t("Tenggat (menurut klien)", "Timeline (as stated by client)")}</label><input id="l-deadline_text" name="deadline_text" defaultValue={l.deadline_text ?? ""} /></div>
          </div>
          <label htmlFor="l-summary">{t("Ringkasan kebutuhan", "Requirements summary")}</label><textarea id="l-summary" name="summary" defaultValue={l.summary ?? ""} />
          <label htmlFor="l-missing_info">{t("Hal yang perlu dikonfirmasi ke klien", "Points to clarify with the client")}</label><textarea id="l-missing_info" name="missing_info" defaultValue={l.missing_info ?? ""} />
          <div className="actions"><Submit pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit></div>
        </form>
        <div>
          <div className="panel">
            <h2>{t("Konversi menjadi proyek", "Convert to project")}</h2>
            {l.project_id ? (
              <p>{t("Sudah dikonversi menjadi proyek: ", "Already converted to a project: ")}<Link href={`/projects/${l.project_id}`}>{t("lihat proyek", "view project")}</Link></p>
            ) : (
              <form action={convertLead}>
                <input type="hidden" name="id" value={l.id} />
                <label htmlFor="l-kind">{t("Jenis", "Type")}</label>
                <select id="l-kind" name="kind" defaultValue="proyek">{Object.entries(PROJECT_KINDS).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select>
                {brands.length > 0 && (
                  <>
                    <label htmlFor="l-brand">{t("Brand", "Brands")}</label>
                    {/* Brand yang namanya sama dengan klien langsung terpilih; tetap bisa diganti. */}
                    <select id="l-brand" name="brand_id" key={l.client_name} defaultValue={brands.find((b) => b.name.toLowerCase() === l.client_name.trim().toLowerCase())?.id ?? ""}>
                      <option value="">{t("Tanpa brand", "No brand")}</option>{brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </>
                )}
                <div className="actions"><Submit pendingText={t("Membuat…", "Creating…")}>{t("Buat proyek", "Create project")}</Submit></div>
              </form>
            )}
          </div>
          {l.raw_text && (
            <div className="panel">
              <h2>{t("Sumber brief", "Brief source")}</h2>
              <pre className="report muted">{l.raw_text}</pre>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

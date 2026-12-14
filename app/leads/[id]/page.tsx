import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { LEAD_STATUSES, PROJECT_KINDS, isKey } from "@/lib/config";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { PageHeader, StatusTag } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { convertLead, updateLead } from "../../actions";

type Lead = {
  id: number; agency: string | null; client_name: string; contact_name: string | null; phone: string | null;
  city: string | null; summary: string | null; services: string | null; budget_text: string | null;
  deadline_text: string | null; missing_info: string | null; raw_text: string | null; status: string;
  ai_extracted: number; project_id: number | null;
};

export default async function LeadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id } = await params;
  const l = db().prepare("SELECT * FROM leads WHERE id=?").get(Number(id)) as Lead | undefined;
  if (!l || !canAccess(user, l.agency, true)) notFound();
  return (
    <>
      <PageHeader back={{ href: "/leads", label: "Lead & brief" }} title={l.client_name}
        sub={<><StatusTag status={l.status} label={isKey(LEAD_STATUSES, l.status) ? LEAD_STATUSES[l.status] : l.status} />{l.ai_extracted ? <span className="tag ai">diisi AI, perlu dicek</span> : null}</>} />
      <Flash searchParams={searchParams} />
      <div className="grid2">
        <form className="panel" action={updateLead} key={`${l.status}|${l.agency}`}>
          <input type="hidden" name="id" value={l.id} />
          <label htmlFor="l-client_name">Nama klien / brand</label><input id="l-client_name" name="client_name" defaultValue={l.client_name} required />
          <div className="grid2">
            <div><label htmlFor="l-agency">Agency</label>
              <select id="l-agency" name="agency" defaultValue={l.agency ?? ""}><option value="">Belum jelas</option><option value="NRT">Studio Narta</option><option value="WPB">WP Build</option></select></div>
            <div><label htmlFor="l-status">Status</label>
              <select id="l-status" name="status" defaultValue={l.status}>{Object.entries(LEAD_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><label htmlFor="l-contact_name">Kontak</label><input id="l-contact_name" name="contact_name" defaultValue={l.contact_name ?? ""} /></div>
            <div><label htmlFor="l-phone">No. WhatsApp</label><input id="l-phone" name="phone" defaultValue={l.phone ?? ""} /></div>
            <div><label htmlFor="l-city">Kota</label><input id="l-city" name="city" defaultValue={l.city ?? ""} /></div>
            <div><label htmlFor="l-services">Layanan</label><input id="l-services" name="services" defaultValue={l.services ?? ""} /></div>
            <div><label htmlFor="l-budget_text">Budget (kata klien)</label><input id="l-budget_text" name="budget_text" defaultValue={l.budget_text ?? ""} /></div>
            <div><label htmlFor="l-deadline_text">Deadline (kata klien)</label><input id="l-deadline_text" name="deadline_text" defaultValue={l.deadline_text ?? ""} /></div>
          </div>
          <label htmlFor="l-summary">Ringkasan kebutuhan</label><textarea id="l-summary" name="summary" defaultValue={l.summary ?? ""} />
          <label htmlFor="l-missing_info">Info yang belum ada (tanyakan ke klien)</label><textarea id="l-missing_info" name="missing_info" defaultValue={l.missing_info ?? ""} />
          <div className="actions"><Submit pendingText="Menyimpan">Simpan</Submit></div>
        </form>
        <div>
          <div className="panel">
            <h2>Jadikan proyek</h2>
            {l.project_id ? (
              <p>Sudah menjadi proyek: <Link href={`/projects/${l.project_id}`}>buka proyek</Link></p>
            ) : (
              <form action={convertLead}>
                <input type="hidden" name="id" value={l.id} />
                <p className="muted">Membuat data klien dan proyek dengan kode {l.agency ?? "NRT/WPB"}-{new Date().getFullYear()}-NNN.</p>
                <label htmlFor="l-kind">Jenis</label>
                <select id="l-kind" name="kind" defaultValue="proyek">{Object.entries(PROJECT_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                <div className="actions"><Submit pendingText="Membuat proyek">Buat proyek</Submit></div>
              </form>
            )}
          </div>
          {l.raw_text && (
            <div className="panel">
              <h2>Sumber brief</h2>
              <pre className="report muted">{l.raw_text}</pre>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

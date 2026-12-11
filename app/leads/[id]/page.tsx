import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { must, supabase } from "@/lib/supabase/server";
import { LEAD_STATUSES, PROJECT_KINDS } from "@/lib/config";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { convertLead, updateLead } from "../../actions";

type Lead = {
  id: number; agency: string | null; client_name: string; contact_name: string | null; phone: string | null;
  city: string | null; summary: string | null; services: string | null; budget_text: string | null;
  deadline_text: string | null; missing_info: string | null; raw_text: string | null; status: string;
  ai_extracted: boolean; project_id: number | null;
};

export default async function LeadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  await requireUser();
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n)) notFound();
  const l = must(await (await supabase()).from("leads").select("*").eq("id", n).maybeSingle()) as Lead | null;
  if (!l) notFound();
  return (
    <>
      <h1>{l.client_name} {l.ai_extracted ? <span className="tag ai">diisi AI, perlu dicek</span> : null}</h1>
      <Flash searchParams={searchParams} />
      <div className="grid2">
        <form className="panel" action={updateLead}>
          <input type="hidden" name="id" value={l.id} />
          <label>Nama klien / brand</label><input name="client_name" defaultValue={l.client_name} required />
          <div className="grid2">
            <div><label>Agency</label>
              <select name="agency" defaultValue={l.agency ?? ""}><option value="">Belum jelas</option><option value="NRT">Studio Narta</option><option value="WPB">WP Build</option></select></div>
            <div><label>Status</label>
              <select name="status" defaultValue={l.status}>{Object.entries(LEAD_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><label>Kontak</label><input name="contact_name" defaultValue={l.contact_name ?? ""} /></div>
            <div><label>No. WhatsApp</label><input name="phone" defaultValue={l.phone ?? ""} /></div>
            <div><label>Kota</label><input name="city" defaultValue={l.city ?? ""} /></div>
            <div><label>Layanan</label><input name="services" defaultValue={l.services ?? ""} /></div>
            <div><label>Budget (kata klien)</label><input name="budget_text" defaultValue={l.budget_text ?? ""} /></div>
            <div><label>Deadline (kata klien)</label><input name="deadline_text" defaultValue={l.deadline_text ?? ""} /></div>
          </div>
          <label>Ringkasan kebutuhan</label><textarea name="summary" defaultValue={l.summary ?? ""} />
          <label>Info yang belum ada (tanyakan ke klien)</label><textarea name="missing_info" defaultValue={l.missing_info ?? ""} />
          <div style={{ marginTop: 10 }}><button>Simpan</button></div>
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
                <label>Jenis</label>
                <select name="kind" defaultValue="proyek">{Object.entries(PROJECT_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                <div style={{ marginTop: 10 }}><button>Buat proyek</button></div>
              </form>
            )}
          </div>
          {l.raw_text && (
            <div className="panel">
              <h2>Chat asli</h2>
              <pre className="report muted">{l.raw_text}</pre>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { LEAD_STATUSES } from "@/lib/config";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { createLeadFromChat, createLeadManual } from "../actions";

export default async function LeadsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const scope = scopeOf(user);
  // Lead yang agency-nya belum jelas terlihat semua divisi supaya bisa dipilah.
  const leads = db()
    .prepare("SELECT id, agency, client_name, services, status, ai_extracted, created_at FROM leads WHERE (? IS NULL OR agency IS NULL OR agency=?) ORDER BY id DESC LIMIT 200")
    .all(scope, scope) as { id: number; agency: string | null; client_name: string; services: string | null; status: keyof typeof LEAD_STATUSES; ai_extracted: number; created_at: string }[];

  return (
    <>
      <h1>Lead &amp; brief</h1>
      <Flash searchParams={searchParams} />
      <div className="grid2">
        <form className="panel" action={createLeadFromChat}>
          <h2>Dari chat WhatsApp <span className="tag ai">AI</span></h2>
          <p className="muted">Tempel percakapan dengan calon klien. AI mengisi brief dan daftar pertanyaan yang belum terjawab. Hasilnya draf; periksa sebelum dipakai.</p>
          <textarea name="raw" required minLength={20} rows={8} placeholder="[10.12 09:14] Bu Sari: Halo kak, saya mau tanya paket sosmed untuk coffee shop saya di Malang..." />
          <div style={{ marginTop: 10 }}><button className="ai">Ekstrak brief dengan AI</button></div>
        </form>
        <form className="panel" action={createLeadManual}>
          <h2>Input manual</h2>
          <label>Nama klien / brand</label><input name="client_name" required />
          <label>Agency</label>
          <select name="agency" defaultValue=""><option value="">Belum jelas</option><option value="NRT">Studio Narta</option><option value="WPB">WP Build</option></select>
          <label>No. WhatsApp</label><input name="phone" />
          <label>Ringkasan kebutuhan</label><textarea name="summary" rows={3} />
          <div style={{ marginTop: 10 }}><button className="ghost">Simpan lead</button></div>
        </form>
      </div>
      <div className="panel">
        <table>
          <thead><tr><th>Tanggal</th><th>Agency</th><th>Klien</th><th>Layanan</th><th>Status</th></tr></thead>
          <tbody>
            {leads.map((l) => (
              <tr key={l.id}>
                <td>{l.created_at.slice(0, 10)}</td>
                <td><AgencyTag agency={l.agency} /></td>
                <td><Link href={`/leads/${l.id}`}>{l.client_name}</Link> {l.ai_extracted ? <span className="tag ai">AI</span> : null}</td>
                <td>{l.services}</td>
                <td>{LEAD_STATUSES[l.status] ?? l.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {leads.length === 0 && <p className="muted">Belum ada lead.</p>}
      </div>
    </>
  );
}

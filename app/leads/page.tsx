import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { LEAD_STATUSES } from "@/lib/config";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader, StatusTag } from "@/lib/ui/Page";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { fmtDate } from "@/lib/util";
import { BRIEF_ACCEPT, MAX_BRIEF_FILES, MAX_BRIEF_FILE_BYTES, MAX_BRIEF_TOTAL_BYTES } from "@/lib/briefFiles";
import { LeadAiForm } from "@/lib/ui/LeadAiForm";
import { createLeadManual } from "../actions";

export default async function LeadsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const scope = scopeOf(user);
  // Lead yang agency-nya belum jelas terlihat semua divisi supaya bisa dipilah.
  const leads = db()
    .prepare("SELECT id, agency, client_name, services, status, ai_extracted, created_at FROM leads WHERE (? IS NULL OR agency IS NULL OR agency=?) ORDER BY id DESC LIMIT 200")
    .all(scope, scope) as { id: number; agency: string | null; client_name: string; services: string | null; status: keyof typeof LEAD_STATUSES; ai_extracted: number; created_at: string }[];

  return (
    <>
      <PageHeader title="Lead & brief" icon="leads" color="#5856d6" sub="Calon klien dari kedua agency, sebelum menjadi proyek." />
      <Flash searchParams={searchParams} />
      <details className="disc" open={leads.length === 0}>
        <summary><Icon name="plus" />Lead baru<span className="muted">Tempel chat, lampirkan PDF atau gambar, atau isi manual</span></summary>
        <div className="disc-b grid2">
          <LeadAiForm accept={BRIEF_ACCEPT} maxFiles={MAX_BRIEF_FILES} maxFileBytes={MAX_BRIEF_FILE_BYTES} maxTotalBytes={MAX_BRIEF_TOTAL_BYTES} />
          <form action={createLeadManual}>
            <h2>Input manual</h2>
            <label htmlFor="cn">Nama klien / brand</label><input id="cn" name="client_name" required />
            <label htmlFor="ag">Agency</label>
            <select id="ag" name="agency" defaultValue=""><option value="">Belum jelas</option><option value="NRT">Studio Narta</option><option value="WPB">WP Build</option></select>
            <label htmlFor="ph">No. WhatsApp</label><input id="ph" name="phone" type="tel" inputMode="tel" autoComplete="off" />
            <label htmlFor="sm">Ringkasan kebutuhan</label><textarea id="sm" name="summary" rows={3} />
            <div className="actions"><Submit className="ghost" pendingText="Menyimpan">Simpan lead</Submit></div>
          </form>
        </div>
      </details>
      <div className="panel">
        {leads.length === 0 ? <Empty title="Belum ada lead">Tambahkan lead pertama dari chat WhatsApp, berkas brief, atau isi manual di atas.</Empty> : (
          <table className="rt">
            <thead><tr><th>Klien</th><th>Agency</th><th>Layanan</th><th>Status</th><th>Masuk</th></tr></thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.id}>
                  <td className="pri"><Link href={`/leads/${l.id}`}>{l.client_name}</Link> {l.ai_extracted ? <span className="tag ai">AI</span> : null}</td>
                  <td data-l="Agency">{l.agency ? <AgencyTag agency={l.agency} /> : <span className="muted">Belum jelas</span>}</td>
                  <td data-l="Layanan">{l.services || <span className="muted">-</span>}</td>
                  <td data-l="Status"><StatusTag status={l.status} label={LEAD_STATUSES[l.status] ?? l.status} /></td>
                  <td data-l="Masuk" className="num">{fmtDate(l.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

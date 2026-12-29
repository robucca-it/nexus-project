import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { LEAD_STATUSES } from "@/lib/config";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader, StatusTag } from "@/lib/ui/Page";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { createLeadManual, deleteLead } from "../actions";
import { getT } from "@/lib/i18nServer";

export default async function LeadsPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const { baru } = await searchParams;
  const scope = scopeOf(user);
  const isAdmin = user.role === "admin";
  // Lead yang agency-nya belum jelas terlihat semua divisi supaya bisa dipilah.
  const leads = db()
    .prepare("SELECT id, agency, client_name, services, status, ai_extracted, created_at FROM leads WHERE (? IS NULL OR agency IS NULL OR agency=?) ORDER BY id DESC LIMIT 200")
    .all(scope, scope) as { id: number; agency: string | null; client_name: string; services: string | null; status: keyof typeof LEAD_STATUSES; ai_extracted: number; created_at: string }[];

  return (
    <>
      <PageHeader title={t("Prospek & brief", "Leads & briefs")} icon="leads" color="#5856d6" />
      <Flash searchParams={searchParams} />
      <details className="disc" id="baru" open={leads.length === 0 || baru === "1"}>
        <summary><Icon name="plus" />{t("Prospek baru", "New lead")}</summary>
        <div className="disc-b grid2">
          <div>
            <h2>{t("Dari percakapan atau file ", "From a chat or file ")}<span className="tag ai">AI</span></h2>
            <p className="muted">{t("Tempel percakapan WhatsApp atau lampirkan brief (PDF atau gambar) di Sora, lalu pilih Buat prospek.", "Paste a WhatsApp chat or attach a brief (PDF or image) in Sora, then select Create lead.")}</p>
            <Link className="btn ai" href="/asisten?ke=umum"><Icon name="sparkle" />{t("Buka Sora", "Open Sora")}</Link>
          </div>
          <form action={createLeadManual}>
            <h2>{t("Input manual", "Manual entry")}</h2>
            <label htmlFor="cn">{t("Nama klien / brand", "Client / brand name")}</label><input id="cn" name="client_name" required />
            <label htmlFor="ag">{t("Divisi", "Division")}</label>
            <select id="ag" name="agency" defaultValue=""><option value="">{t("Belum ditentukan", "Not set")}</option><option value="NRT">Studio Narta</option><option value="WPB">WP Build</option></select>
            <label htmlFor="ph">{t("Nomor WhatsApp", "WhatsApp number")}</label><input id="ph" name="phone" type="tel" inputMode="tel" autoComplete="off" />
            <label htmlFor="sm">{t("Ringkasan kebutuhan", "Requirements summary")}</label><textarea id="sm" name="summary" rows={3} />
            <div className="actions"><Submit className="ghost" pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan prospek", "Save lead")}</Submit></div>
          </form>
        </div>
      </details>
      <div className="panel">
        {leads.length === 0 ? <Empty title={t("Belum ada prospek", "No leads yet")} /> : (
          <table className="rt">
            <thead><tr><th>{t("Klien", "Client")}</th><th>{t("Divisi", "Division")}</th><th>{t("Layanan", "Services")}</th><th>Status</th><th>{t("Diterima", "Received")}</th>{isAdmin && <th><span className="sr">{t("Hapus", "Delete")}</span></th>}</tr></thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.id}>
                  <td className="pri"><Link href={`/leads/${l.id}`}>{l.client_name}</Link> {l.ai_extracted ? <span className="tag ai">AI</span> : null}</td>
                  <td data-l={t("Divisi", "Division")} className="nl">{l.agency ? <AgencyTag agency={l.agency} /> : <span className="muted">{t("Belum ditentukan", "Not set")}</span>}</td>
                  <td data-l={t("Layanan", "Services")} className={l.services ? "nl" : "nil"}>{l.services || <span className="muted">-</span>}</td>
                  <td data-l="Status" className="nl st"><StatusTag status={l.status} label={t(LEAD_STATUSES[l.status] ?? l.status)} /></td>
                  <td data-l={t("Diterima", "Received")} className="num">{t.date(l.created_at)}</td>
                  {isAdmin && (
                    <td className="act">
                      <form action={deleteLead}>
                        <input type="hidden" name="id" value={l.id} />
                        <Submit className="ib danger" aria-label={t(`Hapus prospek: ${l.client_name}`, `Delete lead: ${l.client_name}`)} title={t("Hapus prospek", "Delete lead")} confirmText={t(`Hapus "${l.client_name}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${l.client_name}"? This cannot be undone.`)}><Icon name="trash" /></Submit>
                      </form>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

import type { Metadata } from "next";
import { db } from "@/lib/db";
import { CONTENT_STATUSES, isKey } from "@/lib/config";
import { findActiveLink } from "@/lib/content";
import { CLIENT_VISIBLE_STATUSES, attachmentsFor, previewKind } from "@/lib/files";
import { clock } from "@/lib/ui/ScheduleTag";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { clientDecision } from "../actions";
import { getT } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

// Halaman pratinjau untuk KLIEN: tanpa login, tanpa navigasi internal.
// Hanya menampilkan konten satu proyek + satu bulan yang sudah dikirim ke review.
// Data internal (shot list, catatan tim, jumlah revisi, label AI) tidak ditampilkan.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Pratinjau konten", "Content preview"), robots: { index: false, follow: false } };
}
export const dynamic = "force-dynamic";

type Item = {
  id: number; publish_date: string; publish_time: string | null; platform: string; idea: string; caption: string | null;
  hook: string | null; script: string | null; hashtags: string | null; cta: string | null; status: string;
};

const MONTHS = [m("Januari", "January"), m("Februari", "February"), m("Maret", "March"), "April", m("Mei", "May"), m("Juni", "June"), m("Juli", "July"), m("Agustus", "August"), "September", m("Oktober", "October"), "November", m("Desember", "December")];

export default async function ReviewPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: SearchParams }) {
  const t = await getT();
  const { token } = await params;
  const conn = db();
  const link = findActiveLink(conn, token);
  if (!link) {
    return (
      <div className="review">
        <div className="panel">
          <h1>{t("Tautan ini sudah tidak aktif", "This link is no longer active")}</h1>
          <p>{t("Silakan minta tautan baru kepada tim Studio Narta.", "Please request a new link from the Studio Narta team.")}</p>
        </div>
      </div>
    );
  }
  const client = conn
    .prepare("SELECT c.name FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .pluck()
    .get(link.project_id) as string;
  const items = conn
    .prepare(
      `SELECT id, publish_date, publish_time, platform, idea, caption, hook, script, hashtags, cta, status FROM content_items
       WHERE project_id=? AND substr(publish_date,1,7)=? AND status IN (${CLIENT_VISIBLE_STATUSES.map((s) => `'${s}'`).join(",")})
       ORDER BY publish_date, publish_time IS NULL, publish_time, id`,
    )
    .all(link.project_id, link.month) as Item[];
  const waiting = items.filter((i) => i.status === "review_klien").length;
  const attachments = attachmentsFor(conn, link.project_id, items.map((i) => i.id));
  const fileUrl = (id: number) => `/review/${token}/berkas/${id}`;

  return (
    <div className="review">
      <p className="muted">{t("Studio Narta · pratinjau konten", "Studio Narta · content preview")}</p>
      <h1>{client} · {t.month(link.month)}</h1>
      <p>{waiting ? t(`${waiting} konten menunggu persetujuan Anda.`, waiting === 1 ? "1 content item is awaiting your approval." : `${waiting} content items are awaiting your approval.`) : t("Semua konten sudah ditinjau.", "All content has been reviewed.")}</p>
      <Flash searchParams={searchParams} />
      {items.map((c) => (
        <div className="panel" key={c.id} id={`k${c.id}`}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 style={{ margin: 0 }}>{c.publish_date}{c.publish_time && ` · ${clock(c.publish_time, t)} WIB`} · {c.platform}</h2>
            <span className={`tag st-${c.status}`}>{t(isKey(CONTENT_STATUSES, c.status) ? CONTENT_STATUSES[c.status] : c.status)}</span>
          </div>
          <p><b>{c.idea}</b></p>
          {(attachments.get(c.id) ?? []).length > 0 && (
            <div className="rv-media">
              {(attachments.get(c.id) ?? []).map((f) => {
                const kind = previewKind(f.mime);
                // eslint-disable-next-line @next/next/no-img-element -- berkas di object storage lewat URL bertanda tangan; next/image tidak bisa mengambilnya
                if (kind === "image") return <a key={f.id} href={fileUrl(f.id)} target="_blank" rel="noreferrer"><img src={fileUrl(f.id)} alt={t(`Visual konten: ${f.name}`, `Content visual: ${f.name}`)} loading="lazy" /></a>;
                if (kind === "video") return <video key={f.id} src={fileUrl(f.id)} controls preload="none" playsInline aria-label={t(`Video konten: ${f.name}`, `Content video: ${f.name}`)} />;
                return <a key={f.id} className="btn ghost small" href={fileUrl(f.id)}>{t("Unduh ", "Download ")}{f.name}</a>;
              })}
            </div>
          )}
          {c.hook && <p><span className="muted">Hook</span><br />{c.hook}</p>}
          {c.script && <details><summary>{t("Naskah video", "Video script")}</summary><pre className="report">{c.script}</pre></details>}
          <pre className="report caption">{c.caption ?? ""}{c.hashtags ? `\n\n${c.hashtags}` : ""}</pre>
          {c.status === "review_klien" && (
            <form action={clientDecision} className="decide">
              <input type="hidden" name="token" value={token} />
              <input type="hidden" name="content_id" value={c.id} />
              <label htmlFor={`b${c.id}`}>{t("Catatan revisi", "Revision notes")}</label>
              <textarea id={`b${c.id}`} name="body" rows={3} maxLength={2000} placeholder={t("Contoh: ganti foto pertama, ringkas caption", "Example: replace the first photo, shorten the caption")} />
              <div className="row" style={{ marginTop: 10 }}>
                <input name="author" placeholder={t("Nama Anda", "Your name")} maxLength={80} style={{ width: 200 }} aria-label={t("Nama Anda", "Your name")} />
                <button name="decision" value="setuju">{t("Setujui", "Approve")}</button>
                <button name="decision" value="revisi" className="ghost">{t("Minta revisi", "Request revision")}</button>
              </div>
            </form>
          )}
        </div>
      ))}
      {items.length === 0 && <p className="muted">{t("Belum ada konten bulan ini.", "No content for this month.")}</p>}
    </div>
  );
}


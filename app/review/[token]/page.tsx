import type { Metadata } from "next";
import { db } from "@/lib/db";
import { CONTENT_STATUSES, isKey } from "@/lib/config";
import { findActiveLink } from "@/lib/content";
import { CLIENT_VISIBLE_STATUSES, attachmentsFor, previewKind } from "@/lib/files";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { clientDecision } from "../actions";

// Halaman pratinjau untuk KLIEN: tanpa login, tanpa navigasi internal.
// Hanya menampilkan konten satu proyek + satu bulan yang sudah dikirim ke review.
// Data internal (shot list, catatan tim, jumlah revisi, label AI) tidak ditampilkan.

export const metadata: Metadata = { title: "Pratinjau konten", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Item = {
  id: number; publish_date: string; platform: string; idea: string; caption: string | null;
  hook: string | null; script: string | null; hashtags: string | null; cta: string | null; status: string;
};

const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

export default async function ReviewPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: SearchParams }) {
  const { token } = await params;
  const conn = db();
  const link = findActiveLink(conn, token);
  if (!link) {
    return (
      <div className="review">
        <div className="panel">
          <h1>Link tidak berlaku</h1>
          <p>Link pratinjau ini sudah kedaluwarsa atau dicabut. Minta link baru ke tim Studio Narta.</p>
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
      `SELECT id, publish_date, platform, idea, caption, hook, script, hashtags, cta, status FROM content_items
       WHERE project_id=? AND substr(publish_date,1,7)=? AND status IN (${CLIENT_VISIBLE_STATUSES.map((s) => `'${s}'`).join(",")})
       ORDER BY publish_date, id`,
    )
    .all(link.project_id, link.month) as Item[];
  const waiting = items.filter((i) => i.status === "review_klien").length;
  const attachments = attachmentsFor(conn, link.project_id, items.map((i) => i.id));
  const fileUrl = (id: number) => `/review/${token}/berkas/${id}`;

  return (
    <div className="review">
      <p className="muted">Studio Narta · pratinjau konten</p>
      <h1>{client} · {monthName(link.month)}</h1>
      <p>{waiting ? `${waiting} konten menunggu persetujuan Anda.` : "Tidak ada konten yang menunggu persetujuan."} Setujui, atau tulis catatan revisi per konten.</p>
      <Flash searchParams={searchParams} />
      {items.map((c) => (
        <div className="panel" key={c.id} id={`k${c.id}`}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 style={{ margin: 0 }}>{c.publish_date} · {c.platform}</h2>
            <span className={`tag st-${c.status}`}>{isKey(CONTENT_STATUSES, c.status) ? CONTENT_STATUSES[c.status] : c.status}</span>
          </div>
          <p><b>{c.idea}</b></p>
          {(attachments.get(c.id) ?? []).length > 0 && (
            <div className="rv-media">
              {(attachments.get(c.id) ?? []).map((f) => {
                const kind = previewKind(f.mime);
                // eslint-disable-next-line @next/next/no-img-element -- berkas di object storage lewat URL bertanda tangan; next/image tidak bisa mengambilnya
                if (kind === "image") return <a key={f.id} href={fileUrl(f.id)} target="_blank" rel="noreferrer"><img src={fileUrl(f.id)} alt={`Visual konten: ${f.name}`} loading="lazy" /></a>;
                if (kind === "video") return <video key={f.id} src={fileUrl(f.id)} controls preload="none" playsInline aria-label={`Video konten: ${f.name}`} />;
                return <a key={f.id} className="btn ghost small" href={fileUrl(f.id)}>Unduh {f.name}</a>;
              })}
            </div>
          )}
          {c.hook && <p><span className="muted">Pembuka video</span><br />{c.hook}</p>}
          {c.script && <details><summary>Naskah video</summary><pre className="report">{c.script}</pre></details>}
          <pre className="report caption">{c.caption ?? ""}{c.hashtags ? `\n\n${c.hashtags}` : ""}</pre>
          {c.status === "review_klien" && (
            <form action={clientDecision} className="decide">
              <input type="hidden" name="token" value={token} />
              <input type="hidden" name="content_id" value={c.id} />
              <label htmlFor={`b${c.id}`}>Catatan revisi (isi jika minta revisi)</label>
              <textarea id={`b${c.id}`} name="body" rows={3} maxLength={2000} placeholder="Mis. ganti foto pembuka, caption terlalu panjang" />
              <div className="row" style={{ marginTop: 10 }}>
                <input name="author" placeholder="Nama Anda" maxLength={80} style={{ width: 200 }} aria-label="Nama Anda" />
                <button name="decision" value="setuju">Setujui</button>
                <button name="decision" value="revisi" className="ghost">Minta revisi</button>
              </div>
            </form>
          )}
        </div>
      ))}
      {items.length === 0 && <p className="muted">Belum ada konten yang dikirim untuk bulan ini.</p>}
    </div>
  );
}


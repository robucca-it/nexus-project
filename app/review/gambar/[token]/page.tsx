import type { Metadata } from "next";
import { DRAWING_STATUSES, isKey } from "@/lib/config";
import { db } from "@/lib/db";
import { findShared } from "@/lib/drawings";
import { previewKind } from "@/lib/files";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { clientDrawingAction } from "../actions";
import { getT } from "@/lib/i18nServer";

// Halaman untuk KLIEN: tanpa login, tanpa navigasi internal. Hanya versi yang dikirim tim untuk
// direview dari satu gambar kerja, dan keputusan yang pernah ditulis lewat link. Versi lain dan
// komentar internal tim tidak ditampilkan.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Tinjauan gambar", "Drawing review"), robots: { index: false, follow: false } };
}
export const dynamic = "force-dynamic";

export default async function DrawingReviewPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: SearchParams }) {
  const t = await getT();
  const { token } = await params;
  const d = findShared(db(), token);
  if (!d) {
    return (
      <div className="review">
        <div className="panel">
          <h1>{t("Tautan ini sudah tidak aktif", "This link is no longer active")}</h1>
          <p>{t("Silakan minta tautan baru kepada tim WP Build.", "Please request a new link from the WP Build team.")}</p>
        </div>
      </div>
    );
  }
  const v = d.version;
  if (!v) {
    return (
      <div className="review">
        <p className="muted">{t("WP Build · tinjauan gambar", "WP Build · drawing review")}</p>
        <h1>{d.client} · {d.title}</h1>
        <div className="panel"><p style={{ margin: 0 }}>{t("Versi terbaru sedang disiapkan.", "The latest version is being prepared.")}</p></div>
      </div>
    );
  }
  const inReview = d.status === "review";
  const file = `/review/gambar/${token}/berkas`;
  return (
    <div className="review">
      <p className="muted">{t("WP Build · tinjauan gambar", "WP Build · drawing review")}</p>
      <h1>{d.client} · {d.title}</h1>
      <p>{inReview ? t("Gambar ini menunggu persetujuan Anda.", "This drawing is awaiting your approval.") : `Status: ${t(isKey(DRAWING_STATUSES, d.status) ? DRAWING_STATUSES[d.status] : d.status)}.`}</p>
      <Flash searchParams={searchParams} />
      <div className="panel">
        <p className="muted">{t("Versi ", "Version ")}{v.no} · {v.name}</p>
        {previewKind(v.mime) === "image"
          // eslint-disable-next-line @next/next/no-img-element -- berkas di object storage lewat URL bertanda tangan; next/image tidak bisa mengambilnya
          ? <div className="rv-media"><a href={file} target="_blank" rel="noopener"><img src={file} alt={d.title} /></a></div>
          : <p><a className="btn" href={file} target="_blank" rel="noopener">{t("Buka gambar (PDF)", "Open drawing (PDF)")}</a></p>}
        {d.decisions.length > 0 && (
          <ul className="fb">{d.decisions.map((x, i) => (
            <li key={i}><b>{x.kind === "setuju" ? t("Disetujui", "Approved") : t("Revisi", "Revision")}</b>{t(" oleh ", " by ")}{x.who} <span className="muted">{x.at}</span>{x.body ? <>: {x.body}</> : null}</li>
          ))}</ul>
        )}
        {inReview && (
          <form action={clientDrawingAction} className="decide">
            <input type="hidden" name="token" value={token} /><input type="hidden" name="v" value={v.id} />
            <label htmlFor="rv-a">{t("Nama Anda", "Your name")}</label>
            <input id="rv-a" name="author" maxLength={80} autoComplete="name" />
            <label htmlFor="rv-b">{t("Catatan (wajib untuk permintaan revisi)", "Notes (required when requesting a revision)")}</label>
            <textarea id="rv-b" name="body" rows={3} maxLength={2000} />
            <div className="actions">
              <button name="decision" value="setuju">{t("Setujui", "Approve")}</button>
              <button name="decision" value="revisi" className="ghost">{t("Minta revisi", "Request revision")}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

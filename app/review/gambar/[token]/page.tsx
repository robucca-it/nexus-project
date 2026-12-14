import type { Metadata } from "next";
import { DRAWING_STATUSES, isKey } from "@/lib/config";
import { db } from "@/lib/db";
import { findShared } from "@/lib/drawings";
import { previewKind } from "@/lib/files";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { clientDrawingAction } from "../actions";

// Halaman untuk KLIEN: tanpa login, tanpa navigasi internal. Hanya versi yang dikirim tim untuk
// direview dari satu gambar kerja, dan keputusan yang pernah ditulis lewat link. Versi lain dan
// komentar internal tim tidak ditampilkan.

export const metadata: Metadata = { title: "Review gambar", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function DrawingReviewPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: SearchParams }) {
  const { token } = await params;
  const d = findShared(db(), token);
  if (!d) {
    return (
      <div className="review">
        <div className="panel">
          <h1>Link tidak berlaku</h1>
          <p>Link ini sudah kedaluwarsa atau dicabut. Minta link baru ke tim WP Build.</p>
        </div>
      </div>
    );
  }
  const v = d.version;
  if (!v) {
    return (
      <div className="review">
        <p className="muted">WP Build · review gambar</p>
        <h1>{d.client} · {d.title}</h1>
        <div className="panel"><p style={{ margin: 0 }}>Belum ada versi yang bisa ditampilkan. Tim WP Build sedang menyiapkan versi berikutnya.</p></div>
      </div>
    );
  }
  const inReview = d.status === "review";
  const file = `/review/gambar/${token}/berkas`;
  return (
    <div className="review">
      <p className="muted">WP Build · review gambar</p>
      <h1>{d.client} · {d.title}</h1>
      <p>{inReview ? "Gambar ini menunggu persetujuan Anda. Setujui, atau tulis catatan revisi." : `Status: ${isKey(DRAWING_STATUSES, d.status) ? DRAWING_STATUSES[d.status] : d.status}.`}</p>
      <Flash searchParams={searchParams} />
      <div className="panel">
        <p className="muted">Versi {v.no} · {v.name}</p>
        {previewKind(v.mime) === "image"
          // eslint-disable-next-line @next/next/no-img-element -- berkas di object storage lewat URL bertanda tangan; next/image tidak bisa mengambilnya
          ? <div className="rv-media"><a href={file} target="_blank" rel="noopener"><img src={file} alt={d.title} /></a></div>
          : <p><a className="btn" href={file} target="_blank" rel="noopener">Buka gambar (PDF)</a></p>}
        {d.decisions.length > 0 && (
          <ul className="fb">{d.decisions.map((x, i) => (
            <li key={i}><b>{x.kind === "setuju" ? "Disetujui" : "Revisi"}</b> oleh {x.who} <span className="muted">{x.at}</span>{x.body ? <>: {x.body}</> : null}</li>
          ))}</ul>
        )}
        {inReview && (
          <form action={clientDrawingAction} className="decide">
            <input type="hidden" name="token" value={token} /><input type="hidden" name="v" value={v.id} />
            <label htmlFor="rv-a">Nama Anda</label>
            <input id="rv-a" name="author" maxLength={80} autoComplete="name" />
            <label htmlFor="rv-b">Catatan (wajib bila minta revisi)</label>
            <textarea id="rv-b" name="body" rows={3} maxLength={2000} />
            <div className="actions">
              <button name="decision" value="setuju">Setujui</button>
              <button name="decision" value="revisi" className="ghost">Minta revisi</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

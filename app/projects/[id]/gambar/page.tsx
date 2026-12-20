import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { DRAWING_STATUSES, MAX_FILE_BYTES, isKey } from "@/lib/config";
import { db } from "@/lib/db";
import { listDrawings } from "@/lib/drawings";
import { objectStore } from "@/lib/storage";
import { fmtBytes, fmtDate } from "@/lib/util";
import { AgencyTag, type SearchParams } from "@/lib/ui/Flash";
import { FileUpload } from "@/lib/ui/FileUpload";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader, StatusTag } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { deleteFile } from "../../../files/actions";
import { askReview, createDrawing, removeDrawing, shareDrawing, teamNote, unshareDrawing } from "./actions";
import { FeatureSwitch } from "@/lib/ui/FeatureSwitch";

const NOTE_LABEL = { komentar: "Komentar", setuju: "Disetujui", revisi: "Minta revisi" } as const;

export default async function DrawingsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as { id: number; code: string; agency: string; title: string; client: string } | undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) notFound();
  const drawings = listDrawings(conn, p.id);
  const storageOn = objectStore() !== null;
  const now = new Date().toISOString();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");

  const err = typeof sp.err === "string" ? sp.err : null;
  const ok = typeof sp.ok === "string" ? sp.ok : null;
  const alert = (err || ok) ? <div className={`alert ${err ? "err" : "ok"}`} role="status">{err ?? ok}</div> : null;
  const open = typeof sp.open === "string" ? Number(sp.open) : 0;
  const known = drawings.some((d) => d.id === open);

  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title="Review gambar"
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>}>
        <FeatureSwitch agency={p.agency} slug="gambar" projectId={p.id} />
      </PageHeader>
      {!known && alert}
      {!storageOn && <div className="panel"><p className="muted" style={{ margin: 0 }}>{isSuperAdmin(user)
        ? "Storage belum aktif (lihat README)."
        : "Storage lagi off. Kabari admin."}</p></div>}

      <div className="panel">
        <div className="ph2"><h2>Gambar kerja</h2>{drawings.length > 0 && <span className="muted num">{drawings.length} gambar</span>}</div>
        <form action={createDrawing} className="row dw-new">
          <input type="hidden" name="project_id" value={p.id} />
          <input name="title" required maxLength={160} placeholder="Contoh: Denah lantai 1" aria-label="Nama gambar baru" style={{ flex: "1 1 260px", width: "auto" }} />
          <Submit className="small" pendingText="Membuat…"><Icon name="plus" />Tambah gambar</Submit>
        </form>
        {drawings.length === 0 ? <Empty title="Belum ada gambar kerja" />
          : drawings.map((d) => {
            const latest = d.versions[0];
            const shareOn = !!d.share_token && !!d.share_expires_at && d.share_expires_at > now;
            const inReview = d.status === "review" && d.review_no !== null;
            // Tawarkan minta review kecuali versi terbaru sedang direview atau sudah disetujui.
            const canAsk = d.versions.length > 0 && !((d.status === "review" || d.status === "disetujui") && d.review_file_id === latest.id);
            const label = isKey(DRAWING_STATUSES, d.status) ? DRAWING_STATUSES[d.status] : d.status;
            const reviewed = d.status !== "draf" && isKey(DRAWING_STATUSES, d.status) ? DRAWING_STATUSES[d.status].toLowerCase() : null;
            return (
              <details className="item" id={`g${d.id}`} key={d.id} open={d.id === open || undefined}>
                <summary>
                  <span className="grow"><b>{d.title}</b></span>
                  <span className="muted num">{d.versions.length ? `v${latest.no} · ${fmtDate(latest.uploaded_on)}` : "belum ada versi"}</span>
                  {shareOn && <span className="tag" title="Link klien aktif">link klien</span>}
                  <StatusTag status={d.status} label={d.review_no !== null && d.review_no !== latest?.no ? `${label} (v${d.review_no})` : label} />
                </summary>
                <div className="body flat dw">
                  {d.id === open && alert}
                  <h3>Versi</h3>
                  {d.versions.length > 0 && (
                    <ul className="att-list dw-v">
                      {d.versions.map((v) => (
                        <li key={v.id}>
                          <span className="att-thumb" aria-hidden="true">v{v.no}</span>
                          <span className="att-n"><a href={`/files/${v.id}`} target="_blank" rel="noopener">{v.name}</a><span className="muted num">{fmtBytes(v.size_bytes)} · {fmtDate(v.uploaded_on, true)}{v.uploader ? ` · ${v.uploader}` : ""}{v.id === latest.id ? " · terbaru" : ""}</span>{v.id === d.review_file_id && reviewed && <span className="tag">{reviewed}</span>}</span>
                          <form action={deleteFile}>
                            <input type="hidden" name="id" value={v.id} /><input type="hidden" name="from" value="gambar" />
                            <Submit className="ib danger" aria-label={`Hapus versi ${v.no}: ${v.name}`} title="Hapus versi" confirmText={`Hapus versi ${v.no} ("${v.name}")? Nggak bisa dibalikin.${v.id === d.review_file_id && (d.status === "review" || d.status === "disetujui") ? " Status balik ke Draf." : ""}`}><Icon name="trash" /></Submit>
                          </form>
                        </li>
                      ))}
                    </ul>
                  )}
                  {storageOn && <FileUpload projectId={p.id} maxBytes={MAX_FILE_BYTES} latestId={latest?.id ?? 0} drawingId={d.id} label={d.versions.length ? "Upload versi baru" : "Upload versi pertama"}
                    accept="application/pdf,image/jpeg,image/png,image/webp" hint="PDF, JPG, PNG, atau WebP." />}

                  <div className="actions">
                    {canAsk && (
                      <form action={askReview}>
                        <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={d.id} />
                        <Submit className="small" pendingText="Mengirim…">Minta review versi {latest.no}</Submit>
                      </form>
                    )}
                    {shareOn ? (
                      <form action={unshareDrawing}>
                        <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={d.id} />
                        <Submit className="small danger" pendingText="Mencabut…" confirmText="Cabut link klien? Link-nya langsung nggak bisa dibuka.">Cabut link klien</Submit>
                      </form>
                    ) : d.review_no !== null && (
                      <form action={shareDrawing}>
                        <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={d.id} />
                        <Submit className="small ghost" pendingText="Membuat…">Bikin link klien</Submit>
                      </form>
                    )}
                  </div>
                  {shareOn && (
                    <p className="dw-link">
                      <label htmlFor={`lk${d.id}`}>Link klien (aktif sampai {fmtDate(d.share_expires_at, true)}). Klien cuma lihat versi yang direview.</label>
                      <input id={`lk${d.id}`} readOnly value={`${proto}://${host}/review/gambar/${d.share_token}`} />
                    </p>
                  )}

                  <h3>Catatan</h3>
                  {d.notes.length === 0 ? <p className="muted">Belum ada catatan.</p> : (
                    <ul className="dw-notes">
                      {d.notes.map((n) => (
                        <li key={n.id} className={`k-${n.kind}`}>
                          <span className="dw-nh"><b>{NOTE_LABEL[n.kind]}</b> {n.who ?? "?"}{n.from_client ? <span className="tag">klien</span> : null}<span className="muted num">{n.version_no ? `v${n.version_no} · ` : ""}{n.at}</span></span>
                          {n.body && <p>{n.body}</p>}
                        </li>
                      ))}
                    </ul>
                  )}
                  <form action={teamNote.bind(null, "komentar")}>
                    <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={d.id} />
                    {inReview && <input type="hidden" name="v" value={d.review_file_id!} />}
                    <label htmlFor={`nb${d.id}`}>{inReview ? "Komentar" : "Komentar"}</label>
                    <textarea id={`nb${d.id}`} name="body" rows={3} maxLength={2000} />
                    <div className="actions">
                      <Submit className="small ghost" pendingText="Mengirim…">Kirim komentar</Submit>
                      {inReview && <Submit className="small" formAction={teamNote.bind(null, "setuju")} pendingText="Menyimpan…">Setujui versi {d.review_no}</Submit>}
                      {inReview && <Submit className="small danger" formAction={teamNote.bind(null, "revisi")} pendingText="Menyimpan…">Minta revisi</Submit>}
                    </div>
                  </form>
                  <form action={removeDrawing} className="dw-del">
                    <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={d.id} />
                    <Submit className="small danger" confirmText={`Hapus "${d.title}" dan catatannya? File versinya tetap ada di Berkas.`}>Hapus gambar</Submit>
                  </form>
                </div>
              </details>
            );
          })}
      </div>
    </>
  );
}

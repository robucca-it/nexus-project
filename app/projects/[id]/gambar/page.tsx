import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { DRAWING_STATUSES, MAX_FILE_BYTES, isKey } from "@/lib/config";
import { db } from "@/lib/db";
import { listDrawings } from "@/lib/drawings";
import { objectStore } from "@/lib/storage";
import { AgencyTag, type SearchParams } from "@/lib/ui/Flash";
import { FileUpload } from "@/lib/ui/FileUpload";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader, StatusTag } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { deleteFile } from "../../../files/actions";
import { askReview, createDrawing, removeDrawing, shareDrawing, teamNote, unshareDrawing } from "./actions";
import { getT } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

const NOTE_LABEL = { komentar: m("Komentar", "Comment"), setuju: m("Disetujui", "Approved"), revisi: m("Minta revisi", "Request revision") } as const;

export default async function DrawingsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const t = await getT();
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
  const alert = (err || ok) ? <div className={`alert ${err ? "err" : "ok"}`} role="status">{t(err ?? ok ?? "")}</div> : null;
  const open = typeof sp.open === "string" ? Number(sp.open) : 0;
  const known = drawings.some((d) => d.id === open);

  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title={t("Tinjauan gambar", "Drawing review")}
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>}>
      </PageHeader>
      {!known && alert}
      {!storageOn && <div className="panel"><p className="muted" style={{ margin: 0 }}>{isSuperAdmin(user)
        ? t("Penyimpanan belum aktif (lihat README).", "Storage is not enabled (see README).")
        : t("Penyimpanan belum aktif. Hubungi admin.", "Storage is not enabled. Contact an admin.")}</p></div>}

      <div className="panel">
        <div className="ph2"><h2>{t("Gambar kerja", "Drawings")}</h2>{drawings.length > 0 && <span className="muted num">{drawings.length}{t(" gambar", drawings.length === 1 ? " drawing" : " drawings")}</span>}</div>
        <form action={createDrawing} className="row dw-new fr">
          <input type="hidden" name="project_id" value={p.id} />
          <input name="title" required maxLength={160} placeholder={t("Contoh: Denah lantai 1", "Example: Ground floor plan")} aria-label={t("Nama gambar baru", "New drawing name")} style={{ flex: "1 1 260px", width: "auto" }} />
          <Submit className="small" pendingText={t("Membuat…", "Creating…")}><Icon name="plus" />{t("Tambah gambar", "Add drawing")}</Submit>
        </form>
        {drawings.length === 0 ? <Empty title={t("Belum ada gambar kerja", "No drawings yet")} />
          : drawings.map((d) => {
            const latest = d.versions[0];
            const shareOn = !!d.share_token && !!d.share_expires_at && d.share_expires_at > now;
            const inReview = d.status === "review" && d.review_no !== null;
            // Tawarkan minta review kecuali versi terbaru sedang direview atau sudah disetujui.
            const canAsk = d.versions.length > 0 && !((d.status === "review" || d.status === "disetujui") && d.review_file_id === latest.id);
            const label = t(isKey(DRAWING_STATUSES, d.status) ? DRAWING_STATUSES[d.status] : d.status);
            const reviewed = d.status !== "draf" && isKey(DRAWING_STATUSES, d.status) ? t(DRAWING_STATUSES[d.status]).toLowerCase() : null;
            return (
              <details className="item" data-drop={d.title} id={`g${d.id}`} key={d.id} open={d.id === open || undefined}>
                <summary>
                  <span className="grow"><b>{d.title}</b></span>
                  <span className="muted num">{d.versions.length ? `v${latest.no} · ${t.date(latest.uploaded_on)}` : t("belum ada versi", "no versions yet")}</span>
                  {shareOn && <span className="tag" title={t("Tautan klien aktif", "Client link active")}>{t("tautan klien", "client link")}</span>}
                  <StatusTag status={d.status} label={d.review_no !== null && d.review_no !== latest?.no ? `${label} (v${d.review_no})` : label} />
                </summary>
                <div className="body flat dw">
                  {d.id === open && alert}
                  <h3>{t("Versi", "Version")}</h3>
                  {d.versions.length > 0 && (
                    <ul className="att-list dw-v">
                      {d.versions.map((v) => (
                        <li key={v.id}>
                          <span className="att-thumb" aria-hidden="true">v{v.no}</span>
                          <span className="att-n"><a href={`/files/${v.id}`} target="_blank" rel="noopener">{v.name}</a><span className="muted num">{t.bytes(v.size_bytes)} · {t.date(v.uploaded_on, true)}{v.uploader ? ` · ${v.uploader}` : ""}{v.id === latest.id ? t(" · terbaru", " · latest") : ""}</span>{v.id === d.review_file_id && reviewed && <span className="tag">{reviewed}</span>}</span>
                          <form action={deleteFile}>
                            <input type="hidden" name="id" value={v.id} /><input type="hidden" name="from" value="gambar" />
                            <Submit className="ib danger" aria-label={t(`Hapus versi ${v.no}: ${v.name}`, `Delete version ${v.no}: ${v.name}`)} title={t("Hapus versi", "Delete version")} confirmText={t(`Hapus versi ${v.no} ("${v.name}")? Tindakan ini tidak dapat dibatalkan.${v.id === d.review_file_id && (d.status === "review" || d.status === "disetujui") ? " Status akan kembali ke Draf." : ""}`, `Delete version ${v.no} ("${v.name}")? This cannot be undone.${v.id === d.review_file_id && (d.status === "review" || d.status === "disetujui") ? " The status will be reset to Draft." : ""}`)}><Icon name="trash" /></Submit>
                          </form>
                        </li>
                      ))}
                    </ul>
                  )}
                  {storageOn && <FileUpload projectId={p.id} maxBytes={MAX_FILE_BYTES} latestId={latest?.id ?? 0} drawingId={d.id} label={d.versions.length ? t("Unggah versi baru", "Upload new version") : t("Unggah versi pertama", "Upload first version")}
                    accept="application/pdf,image/jpeg,image/png,image/webp" hint={t("PDF, JPG, PNG, atau WebP.", "PDF, JPG, PNG, or WebP.")} />}

                  <div className="actions">
                    {canAsk && (
                      <form action={askReview}>
                        <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={d.id} />
                        <Submit className="small" pendingText={t("Mengirim…", "Sending…")}>{t("Ajukan tinjauan versi ", "Request review of version ")}{latest.no}</Submit>
                      </form>
                    )}
                    {shareOn ? (
                      <form action={unshareDrawing}>
                        <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={d.id} />
                        <Submit className="small danger" pendingText={t("Mencabut…", "Revoking…")} confirmText={t("Cabut tautan klien? Tautan langsung tidak dapat dibuka.", "Revoke the client link? It will stop working immediately.")}>{t("Cabut tautan klien", "Revoke client link")}</Submit>
                      </form>
                    ) : d.review_no !== null && (
                      <form action={shareDrawing}>
                        <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={d.id} />
                        <Submit className="small ghost" pendingText={t("Membuat…", "Creating…")}>{t("Buat tautan klien", "Create client link")}</Submit>
                      </form>
                    )}
                  </div>
                  {shareOn && (
                    <p className="dw-link">
                      <label htmlFor={`lk${d.id}`}>{t("Tautan klien (berlaku hingga ", "Client link (valid until ")}{t.date(d.share_expires_at, true)}{t("). Klien hanya melihat versi yang sedang ditinjau.", "). The client only sees the version under review.")}</label>
                      <input id={`lk${d.id}`} readOnly value={`${proto}://${host}/review/gambar/${d.share_token}`} />
                    </p>
                  )}

                  <h3>{t("Catatan", "Notes")}</h3>
                  {d.notes.length === 0 ? <p className="muted">{t("Belum ada catatan.", "No notes yet.")}</p> : (
                    <ul className="dw-notes">
                      {d.notes.map((n) => (
                        <li key={n.id} className={`k-${n.kind}`}>
                          <span className="dw-nh"><b>{t(NOTE_LABEL[n.kind])}</b> {n.who ?? "?"}{n.from_client ? <span className="tag">{t("klien", "client")}</span> : null}<span className="muted num">{n.version_no ? `v${n.version_no} · ` : ""}{n.at}</span></span>
                          {n.body && <p>{n.body}</p>}
                        </li>
                      ))}
                    </ul>
                  )}
                  <form action={teamNote.bind(null, "komentar")}>
                    <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={d.id} />
                    {inReview && <input type="hidden" name="v" value={d.review_file_id!} />}
                    <label htmlFor={`nb${d.id}`}>{inReview ? t("Komentar", "Comment") : t("Komentar", "Comment")}</label>
                    <textarea id={`nb${d.id}`} name="body" rows={3} maxLength={2000} />
                    <div className="actions">
                      <Submit className="small ghost" pendingText={t("Mengirim…", "Sending…")}>{t("Kirim komentar", "Send comment")}</Submit>
                      {inReview && <Submit className="small" formAction={teamNote.bind(null, "setuju")} pendingText={t("Menyimpan…", "Saving…")}>{t("Setujui versi ", "Approve version ")}{d.review_no}</Submit>}
                      {inReview && <Submit className="small danger" formAction={teamNote.bind(null, "revisi")} pendingText={t("Menyimpan…", "Saving…")}>{t("Minta revisi", "Request revision")}</Submit>}
                    </div>
                  </form>
                  <form action={removeDrawing} className="dw-del">
                    <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={d.id} />
                    <Submit className="small danger" confirmText={t(`Hapus "${d.title}" beserta catatannya? File versinya tetap tersimpan di Berkas.`, `Delete "${d.title}" and its notes? Its version files remain in Files.`)}>{t("Hapus gambar", "Delete drawing")}</Submit>
                  </form>
                </div>
              </details>
            );
          })}
      </div>
    </>
  );
}

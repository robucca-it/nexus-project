import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { CONTENT_STATUSES, MAX_FILE_BYTES, isKey } from "@/lib/config";
import { parseCaptionAlts, parsePillars, revisionCounts, revisionState } from "@/lib/content";
import { attachmentsFor, previewKind, type Attachment } from "@/lib/files";
import { objectStore } from "@/lib/storage";
import { fmtBytes, todayWIB } from "@/lib/util";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { PageHeader } from "@/lib/ui/Page";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { FileUpload } from "@/lib/ui/FileUpload";
import { deleteFile } from "@/app/files/actions";
import {
  aiContentPackage, aiPlanContent, aiPlanStrategy, aiSummarizeRevisions, createReviewLink, deleteContent,
  revokeReviewLink, saveStrategy, submitForReview, updateContent,
} from "../../../actions";

type Project = { id: number; code: string; agency: string; title: string; revision_limit: number | null; client: string };
type Strategy = { brief: string; audience: string | null; tone: string | null; pillars: string; guardrails: string | null; open_questions: string | null; ai_generated: number; updated_at: string };
type Item = {
  id: number; publish_date: string; platform: string; pillar: string | null; idea: string; caption: string | null; status: string;
  ai_generated: number; hook: string | null; script: string | null; caption_alts: string | null; hashtags: string | null;
  cta: string | null; shot_list: string | null; package_ai: number; revision_todo: string | null;
};
type LinkRow = { id: number; token: string; expires_at: string; revoked: number; created_at: string };
type Feedback = { content_id: number; kind: string; author: string | null; body: string | null; created_at: string };

const isVideo = (platform: string) => /reels|tiktok/i.test(platform);

/** Kotak kecil di depan nama lampiran: gambar tampil langsung (dimuat hanya saat butirnya dibuka), lainnya berlabel. */
function Thumb({ f }: { f: Attachment }) {
  const kind = previewKind(f.mime);
  if (kind !== "image") return <span className="att-thumb" aria-hidden="true">{kind === "video" ? "Video" : "Berkas"}</span>;
  // eslint-disable-next-line @next/next/no-img-element -- berkas di object storage lewat URL bertanda tangan; next/image tidak bisa mengambilnya
  return <a href={`/files/${f.id}`} className="att-thumb"><img src={`/files/${f.id}`} alt="" loading="lazy" /></a>;
}

export default async function KontenPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.title, p.revision_limit, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as Project | undefined;
  if (!p || p.agency !== "NRT" || !canAccess(user, p.agency)) notFound();

  const m = typeof sp.m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.m) ? sp.m : todayWIB().slice(0, 7);
  const openId = typeof sp.open === "string" ? Number(sp.open) : null;

  const st = conn.prepare("SELECT * FROM content_strategies WHERE project_id=?").get(p.id) as Strategy | undefined;
  const pillars = parsePillars(st?.pillars);
  const shareTotal = pillars.reduce((a, x) => a + x.share, 0);
  const items = conn
    .prepare("SELECT * FROM content_items WHERE project_id=? AND substr(publish_date,1,7)=? ORDER BY publish_date, id")
    .all(p.id, m) as Item[];
  const revs = revisionCounts(conn, items.map((i) => i.id));
  const attachments = attachmentsFor(conn, p.id, items.map((i) => i.id));
  const storageOn = objectStore() !== null;
  const feedback = items.length
    ? (conn
        .prepare(
          `SELECT content_id, kind, author, body, created_at FROM content_feedback
           WHERE content_id IN (SELECT value FROM json_each(?)) ORDER BY id`,
        )
        .all(JSON.stringify(items.map((i) => i.id))) as Feedback[])
    : [];
  const links = conn
    .prepare("SELECT id, token, expires_at, revoked, created_at FROM review_links WHERE project_id=? AND month=? ORDER BY id DESC")
    .all(p.id, m) as LinkRow[];
  const now = new Date().toISOString();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const count = (k: string) => items.filter((i) => i.status === k).length;
  const toSubmit = count("draf") + count("revisi");
  const overLimit = items.filter((i) => revisionState(revs.get(i.id) ?? 0, p.revision_limit).over);

  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title="Alur konten" sub={<><span className="num">{p.code}</span><span>{p.client}</span></>} />
      <Flash searchParams={searchParams} />

      {/* 1. Riset & strategi */}
      <form className="panel" id="strategi" action={saveStrategy}>
        <input type="hidden" name="project_id" value={p.id} />
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>1 · Strategi &amp; pilar konten</h2>
          {st?.ai_generated ? <span className="tag ai">draf AI · cek sebelum dipakai</span> : null}
        </div>
        <label htmlFor="brief">Brief klien: brand, produk, audiens, tujuan, konten lama yang berhasil</label>
        <textarea id="brief" name="brief" rows={5} defaultValue={st?.brief ?? ""} required
          placeholder="Tempel brand guideline, catatan meeting, atau jawaban klien. AI hanya memakai yang tertulis di sini." />
        {st && (
          <>
            <div className="grid2">
              <div><label>Audiens</label><textarea name="audience" rows={2} defaultValue={st.audience ?? ""} /></div>
              <div><label>Tone of voice</label><textarea name="tone" rows={2} defaultValue={st.tone ?? ""} /></div>
            </div>
            <label>Pilar konten (porsi total {shareTotal}%{shareTotal !== 100 && pillars.length ? ", sebaiknya 100%" : ""})</label>
            <table>
              <thead><tr><th>Pilar</th><th>Tujuan</th><th style={{ width: 90 }}>Porsi %</th></tr></thead>
              <tbody>
                {[...pillars, { name: "", goal: "", share: 0 }].map((x, i) => (
                  <tr key={i}>
                    <td><input name="pillar_name" defaultValue={x.name} placeholder={i === pillars.length ? "Pilar baru" : ""} aria-label="Nama pilar" /></td>
                    <td><input name="pillar_goal" defaultValue={x.goal} aria-label="Tujuan pilar" /></td>
                    <td><input name="pillar_share" type="number" min={0} max={100} defaultValue={x.name ? x.share : ""} aria-label="Porsi" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="grid2">
              <div><label>Hindari</label><textarea name="guardrails" rows={3} defaultValue={st.guardrails ?? ""} /></div>
              <div><label>Perlu ditanyakan ke klien</label><textarea name="open_questions" rows={3} defaultValue={st.open_questions ?? ""} /></div>
            </div>
          </>
        )}
        <div className="row" style={{ marginTop: 12 }}>
          <Submit className="ai" formAction={aiPlanStrategy} pendingText="AI menyusun strategi"><Icon name="sparkle" />{st ? "Susun ulang dari brief" : "Susun strategi & pilar"}</Submit>
          {st && <button className="ghost">Simpan strategi</button>}
        </div>
        <p className="muted">AI tidak punya data tren real-time; momen dan tren terkini diisi tim di brief.</p>
      </form>

      {/* 2. Kalender + paket konten */}
      <div className="panel" id="kalender">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>2 · Kalender &amp; paket konten</h2>
          <form className="row" method="get">
            <input type="month" name="m" defaultValue={m} style={{ width: 180 }} aria-label="Bulan" />
            <button className="small ghost">Buka bulan</button>
          </form>
        </div>
        <form action={aiPlanContent} className="row" style={{ marginTop: 14, alignItems: "flex-end" }}>
          <input type="hidden" name="project_id" value={p.id} />
          <input type="hidden" name="month" value={m} />
          <div style={{ flex: "3 1 320px" }}>
            <label htmlFor="kb">Arah konten bulan {m} (momen, promo, produk baru)</label>
            <input id="kb" name="brief" required placeholder="Mis. persiapan buka cabang kedua, perbanyak Reels" />
          </div>
          <div style={{ flex: "0 1 110px" }}>
            <label htmlFor="kc">Jumlah</label>
            <input id="kc" type="number" name="count" min={1} max={31} defaultValue={12} />
          </div>
          <Submit className="ai" pendingText="AI membuat kalender"><Icon name="sparkle" />Buat kalender{pillars.length ? " sesuai pilar" : ""}</Submit>
        </form>
        {!pillars.length && <p className="muted">Belum ada pilar: AI akan menebak pilar dari arah konten. Lebih baik susun strategi dulu.</p>}

        <div style={{ marginTop: 16 }}>
          {items.map((c) => {
            const rs = revisionState(revs.get(c.id) ?? 0, p.revision_limit);
            const alts = parseCaptionAlts(c.caption_alts);
            const fb = feedback.filter((f) => f.content_id === c.id);
            const att = attachments.get(c.id) ?? [];
            return (
              <details key={c.id} id={`c${c.id}`} className="item" open={openId === c.id}>
                <summary>
                  <span className="d">{c.publish_date.slice(8)}</span>
                  <span className="grow"><b>{c.idea}</b><span className="muted"> · {c.platform}{c.pillar ? ` · ${c.pillar}` : ""}{att.length > 0 ? ` · ${att.length} lampiran` : ""}</span></span>
                  {c.ai_generated || c.package_ai ? <span className="tag ai">AI</span> : null}
                  {rs.count > 0 && <span className={`tag${rs.over ? " over" : ""}`}>{rs.label}</span>}
                  <span className={`tag st-${c.status}`}>{isKey(CONTENT_STATUSES, c.status) ? CONTENT_STATUSES[c.status] : c.status}</span>
                </summary>
                <form action={updateContent} className="body" key={c.status}>
                  <input type="hidden" name="id" value={c.id} />
                  {c.revision_todo && (
                    <div className="todo"><label htmlFor={`rt${c.id}`}>Perbaikan dari revisi klien</label>
                      <textarea id={`rt${c.id}`} name="revision_todo" rows={3} defaultValue={c.revision_todo} /></div>
                  )}
                  {fb.length > 0 && (
                    <ul className="fb">{fb.map((f, i) => (
                      <li key={i}><b>{f.kind === "setuju" ? "Disetujui" : "Revisi"}</b> {f.author ? `oleh ${f.author}` : ""} <span className="muted">{f.created_at.slice(0, 16)}</span>{f.body ? <>: {f.body}</> : null}</li>
                    ))}</ul>
                  )}
                  <label htmlFor={`cap${c.id}`}>Caption</label>
                  <textarea id={`cap${c.id}`} name="caption" rows={5} defaultValue={c.caption ?? ""} />
                  {alts.length > 1 && (
                    <details className="alts"><summary className="muted">{alts.length} variasi caption dari AI (salin yang cocok ke atas)</summary>
                      {alts.map((a, i) => <pre key={i} className="report">{a}</pre>)}
                    </details>
                  )}
                  <div className="grid2">
                    <div><label>Hashtag</label><textarea name="hashtags" rows={2} defaultValue={c.hashtags ?? ""} /></div>
                    <div><label>CTA</label><textarea name="cta" rows={2} defaultValue={c.cta ?? ""} /></div>
                  </div>
                  {isVideo(c.platform) ? (
                    <>
                      <label>Hook (3 detik pertama)</label><input name="hook" defaultValue={c.hook ?? ""} />
                      <label>Naskah video</label><textarea name="script" rows={5} defaultValue={c.script ?? ""} />
                    </>
                  ) : (
                    <><input type="hidden" name="hook" value={c.hook ?? ""} /><input type="hidden" name="script" value={c.script ?? ""} /></>
                  )}
                  <label>Shot list (satu per baris)</label>
                  <textarea name="shot_list" rows={4} defaultValue={c.shot_list ?? ""} />
                  {!c.revision_todo && <input type="hidden" name="revision_todo" value="" />}
                  <div className="row" style={{ marginTop: 10 }}>
                    <input type="date" name="publish_date" defaultValue={c.publish_date} style={{ width: 160 }} aria-label="Tanggal terbit" />
                    <input type="hidden" name="status_seen" value={c.status} />
                    <select name="status" defaultValue={c.status} style={{ width: 170 }} aria-label="Status">
                      {Object.entries(CONTENT_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                    <button className="small">Simpan</button>
                    <Submit className="ai small" formAction={aiContentPackage} pendingText="AI melengkapi paket"><Icon name="sparkle" />{c.package_ai ? "Buat ulang paket" : "Lengkapi paket konten"}</Submit>
                    <Submit className="small danger" formAction={deleteContent} formNoValidate confirmText={`Hapus konten "${c.idea}"? Tindakan ini tidak bisa dibatalkan.`}>Hapus</Submit>
                  </div>
                  <p className="muted">Paket AI mengisi variasi caption, hashtag, CTA, {isVideo(c.platform) ? "hook, naskah, " : ""}dan shot list. Simpan suntingan dulu sebelum menekannya.</p>
                </form>
                {(storageOn || att.length > 0) && (
                  <div className="body att" id={`att${c.id}`}>
                    <h3>Lampiran visual</h3>
                    {att.length > 0 && (
                      <ul className="att-list">
                        {att.map((f) => (
                          <li key={f.id}>
                            <Thumb f={f} />
                            <span className="att-n"><a href={`/files/${f.id}`}>{f.name}</a><span className="muted num">{fmtBytes(f.size_bytes)}</span></span>
                            <form action={deleteFile}>
                              <input type="hidden" name="id" value={f.id} /><input type="hidden" name="from" value="konten" />
                              <Submit className="ib danger" aria-label={`Hapus lampiran: ${f.name}`} title="Hapus lampiran" confirmText={`Hapus lampiran "${f.name}"? Tindakan ini tidak bisa dibatalkan.`}><Icon name="trash" /></Submit>
                            </form>
                          </li>
                        ))}
                      </ul>
                    )}
                    {storageOn && <FileUpload projectId={p.id} contentId={c.id} maxBytes={MAX_FILE_BYTES} latestId={att.at(-1)?.id ?? 0} label="Lampirkan visual"
                      hint="Gambar atau video konten ini. Klien melihatnya di link pratinjau setelah konten dikirim ke review." />}
                  </div>
                )}
              </details>
            );
          })}
          {items.length === 0 && <p className="muted">Belum ada konten bulan {m}.</p>}
        </div>
      </div>

      {/* 3. Approval klien */}
      <div className="panel" id="approval">
        <h2>3 · Approval klien</h2>
        <p className="row">
          {Object.entries(CONTENT_STATUSES).map(([k, v]) => <span key={k} className={`tag st-${k}`}>{v} {count(k)}</span>)}
        </p>
        <p className="muted">
          Batas revisi proyek: {p.revision_limit ?? "belum ditentukan"} (dihitung per konten, ubah di <Link href={`/projects/${p.id}`}>halaman proyek</Link>).
          Kebijakan batas revisi belum dikonfirmasi client, jadi aplikasi hanya memberi tanda, tidak memblokir.
          {overLimit.length > 0 && <b className="overdue"> {overLimit.length} konten melewati batas.</b>}
        </p>
        <div className="row">
          <form action={submitForReview}>
            <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="month" value={m} />
            <button className="small" disabled={!toSubmit}>Kirim {toSubmit} draf/revisi ke review klien</button>
          </form>
          <form action={createReviewLink}>
            <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="month" value={m} />
            <button className="small ghost">Buat link pratinjau</button>
          </form>
          <form action={aiSummarizeRevisions}>
            <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="month" value={m} />
            <Submit className="ai small" disabled={!count("revisi")} pendingText="AI meringkas revisi"><Icon name="sparkle" />Ringkas {count("revisi")} revisi jadi daftar perbaikan</Submit>
          </form>
        </div>
        {links.length > 0 && (
          <table style={{ marginTop: 14 }}>
            <thead><tr><th>Link untuk klien</th><th>Berlaku sampai</th><th></th></tr></thead>
            <tbody>
              {links.map((l) => {
                const active = !l.revoked && l.expires_at > now;
                const url = `${proto}://${host}/review/${l.token}`;
                return (
                  <tr key={l.id}>
                    <td>{active ? <input readOnly value={url} aria-label="Link pratinjau" /> : <span className="muted">{l.revoked ? "Dicabut" : "Kedaluwarsa"}</span>}</td>
                    <td>{l.expires_at.slice(0, 10)}</td>
                    <td>{active && <form action={revokeReviewLink}><input type="hidden" name="id" value={l.id} /><Submit className="small danger" confirmText="Cabut link ini? Klien tidak bisa lagi membukanya.">Cabut</Submit></form>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="muted">Klien membuka link tanpa login, hanya melihat konten bulan ini yang sudah dikirim ke review, lalu menyetujui atau menulis catatan revisi. Upload ke Instagram tetap manual.</p>
      </div>
    </>
  );
}

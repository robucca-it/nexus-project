import Link from "next/link";
import { getKurs, rp } from "@/lib/money";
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
import { BrandTag } from "@/lib/ui/BrandTag";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { FileUpload } from "@/lib/ui/FileUpload";
import { AskAssistant } from "@/lib/ui/AskAssistant";
import { deleteFile } from "@/app/files/actions";
import { FeatureSwitch } from "@/lib/ui/FeatureSwitch";
import { contentJobs, defaultRatio } from "@/lib/contentMedia";
import { imageOn, mediaUsage, videoOn } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { MediaPoller } from "@/lib/ui/MediaForm";
import { pollMedia } from "../generate/actions";
import { attachContentMedia, generateContentMedia } from "./actions";
import { ImagePreview } from "@/lib/ui/ImagePreview";
import {
  createReviewLink, deleteContent,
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
const RATIOS = ["4:5", "1:1", "9:16", "16:9", "3:4", "4:3"];
const JOB_LABEL: Record<string, [tone: string, label: string]> = {
  queued: ["orange", "Antre"], running: ["blue", "Diproses"], saving: ["blue", "Menyimpan"], failed: ["red", "Gagal"],
};

/** Kotak kecil di depan nama lampiran: gambar tampil langsung (dimuat hanya saat butirnya dibuka), lainnya berlabel. */
function Thumb({ f }: { f: Attachment }) {
  const kind = previewKind(f.mime);
  if (kind !== "image") return <span className="att-thumb" aria-hidden="true">{kind === "video" ? "Video" : "Berkas"}</span>;
  return <ImagePreview id={f.id} alt={f.name} className="att-thumb" />;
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
  const provider = mediaProvider();
  const genOn = storageOn && imageOn(provider);
  const vidOn = videoOn(provider);
  const kurs = getKurs(conn);
  const mediaOver = genOn && mediaUsage(conn).over;
  const aiJobs = genOn ? contentJobs(conn, p.id, items.map((i) => i.id)) : new Map<number, never[]>();
  const activeAi = [...aiJobs.values()].flat().filter((j) => j.status === "queued" || j.status === "running" || j.status === "saving").length;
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
      <PageHeader wide back={{ href: `/projects/${p.id}`, label: p.title }} title="Alur konten" sub={<><span className="num">{p.code}</span><span>{p.client}</span><BrandTag user={user} projectId={p.id} /></>}>
        <FeatureSwitch agency={p.agency} slug="konten" projectId={p.id} />
      </PageHeader>
      <Flash searchParams={searchParams} />

      {/* 1. Riset & strategi */}
      <form className="panel" id="strategi" action={saveStrategy}>
        <input type="hidden" name="project_id" value={p.id} />
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>1 · Strategi &amp; pilar konten</h2>
          {st?.ai_generated ? <span className="tag ai">draf AI · cek dulu</span> : null}
        </div>
        <label htmlFor="brief">Brief klien</label>
        <textarea id="brief" name="brief" rows={5} defaultValue={st?.brief ?? ""} required
          placeholder="Tempel guideline, notulen, atau jawaban klien" />
        {st && (
          <>
            <div className="grid2">
              <div><label htmlFor="aud">Audiens</label><textarea id="aud" name="audience" rows={2} defaultValue={st.audience ?? ""} /></div>
              <div><label htmlFor="tone">Tone of voice</label><textarea id="tone" name="tone" rows={2} defaultValue={st.tone ?? ""} /></div>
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
              <div><label htmlFor="guard">Hindari</label><textarea id="guard" name="guardrails" rows={3} defaultValue={st.guardrails ?? ""} /></div>
              <div><label htmlFor="oq">Perlu ditanya ke klien</label><textarea id="oq" name="open_questions" rows={3} defaultValue={st.open_questions ?? ""} /></div>
            </div>
          </>
        )}
        <div className="row" style={{ marginTop: 12 }}>
          <button className="ghost">{st ? "Simpan strategi" : "Simpan brief"}</button>
          {st && <AskAssistant projectId={p.id} className="ai" text="Susun strategi & pilar konten dari brief yang tersimpan.">{pillars.length ? "Susun ulang" : "Bikin strategi & pilar"}</AskAssistant>}
        </div>
      </form>

      {/* 2. Kalender + paket konten */}
      <div className="panel" id="kalender">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>2 · Kalender &amp; paket konten</h2>
          <form className="row" method="get">
            <input type="month" name="m" defaultValue={m} style={{ width: 180 }} aria-label="Bulan" />
            <button className="small ghost">Buka</button>
          </form>
        </div>
        <div className="row" style={{ marginTop: 14 }}>
          <AskAssistant projectId={p.id} className="ai" text={`Bikin kalender konten ${m}${pillars.length ? " sesuai pilar" : ""}. Arahnya: `}>Bikin kalender</AskAssistant>
        </div>
        {!pillars.length && <p className="muted">Belum ada pilar. Bikin strategi dulu biar kalendernya nyambung.</p>}

        {genOn && <div style={{ marginTop: 12 }}><MediaPoller projectId={p.id} active={activeAi} poll={pollMedia} /></div>}
        <div style={{ marginTop: 16 }}>
          {items.map((c) => {
            const rs = revisionState(revs.get(c.id) ?? 0, p.revision_limit);
            const alts = parseCaptionAlts(c.caption_alts);
            const fb = feedback.filter((f) => f.content_id === c.id);
            const att = attachments.get(c.id) ?? [];
            const jobs = aiJobs.get(c.id) ?? [];
            const attImages = att.filter((f) => /^image\/(jpeg|png|webp)$/.test(f.mime));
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
                    <div className="todo"><label htmlFor={`rt${c.id}`}>Revisi dari klien</label>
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
                    <div><label htmlFor={`ht${c.id}`}>Hashtag</label><textarea id={`ht${c.id}`} name="hashtags" rows={2} defaultValue={c.hashtags ?? ""} /></div>
                    <div><label htmlFor={`cta${c.id}`}>CTA</label><textarea id={`cta${c.id}`} name="cta" rows={2} defaultValue={c.cta ?? ""} /></div>
                  </div>
                  {isVideo(c.platform) ? (
                    <>
                      <label htmlFor={`hk${c.id}`}>Hook (3 detik pertama)</label><input id={`hk${c.id}`} name="hook" defaultValue={c.hook ?? ""} />
                      <label htmlFor={`sc${c.id}`}>Script video</label><textarea id={`sc${c.id}`} name="script" rows={5} defaultValue={c.script ?? ""} />
                    </>
                  ) : (
                    <><input type="hidden" name="hook" value={c.hook ?? ""} /><input type="hidden" name="script" value={c.script ?? ""} /></>
                  )}
                  <label htmlFor={`sl${c.id}`}>Shot list (satu per baris)</label>
                  <textarea id={`sl${c.id}`} name="shot_list" rows={4} defaultValue={c.shot_list ?? ""} />
                  {!c.revision_todo && <input type="hidden" name="revision_todo" value="" />}
                  <div className="row" style={{ marginTop: 10 }}>
                    <input type="date" name="publish_date" defaultValue={c.publish_date} style={{ width: 160 }} aria-label="Tanggal terbit" />
                    <input type="hidden" name="status_seen" value={c.status} />
                    <select name="status" defaultValue={c.status} style={{ width: 170 }} aria-label="Status">
                      {Object.entries(CONTENT_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                    <button className="small">Simpan</button>
                    <AskAssistant projectId={p.id} text={`Lengkapi paket konten id ${c.id} (${c.publish_date}, "${c.idea.slice(0, 80)}").`}>{c.package_ai ? "Bikin ulang paket" : "Lengkapi paket"}</AskAssistant>
                    <Submit className="small danger" formAction={deleteContent} formNoValidate confirmText={`Hapus "${c.idea}"? Nggak bisa dibalikin.`}>Hapus</Submit>
                  </div>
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
                              <Submit className="ib danger" aria-label={`Hapus lampiran: ${f.name}`} title="Hapus lampiran" confirmText={`Hapus "${f.name}"? Nggak bisa dibalikin.`}><Icon name="trash" /></Submit>
                            </form>
                          </li>
                        ))}
                      </ul>
                    )}
                    {storageOn && <FileUpload projectId={p.id} contentId={c.id} maxBytes={MAX_FILE_BYTES} latestId={att.at(-1)?.id ?? 0} label="Lampirin visual"
                      hint="Gambar atau video." />}
                  </div>
                )}
                {genOn && (
                  <div className="body ai-vis" id={`ai${c.id}`}>
                    <h3>Visual AI</h3>
                    {jobs.length > 0 && (
                      <ul className="att-list">
                        {jobs.map((j) => (
                          <li key={j.id}>
                            {j.file_id !== null
                              ? (j.kind === "image"
                                ? <ImagePreview id={j.file_id} alt={`Gambar AI #${j.id}`} className="att-thumb" />
                                : <a href={`/files/${j.file_id}`} className="att-thumb">Video</a>)
                              : <span className="att-thumb" aria-hidden="true">{j.kind === "image" ? "Gambar" : "Video"}</span>}
                            <span className="att-n">
                              {j.file_id !== null ? (j.kind === "image" ? <ImagePreview id={j.file_id} alt={`Gambar AI #${j.id}`} className="txt">Gambar AI #{j.id}</ImagePreview> : <a href={`/files/${j.file_id}`}>Video AI #{j.id}</a>) : <span>{j.kind === "image" ? "Gambar" : "Video"} AI #{j.id}</span>}
                              {j.status === "failed" ? <span className="gen-err">{j.error ?? "Gagal"}</span> : j.status !== "done" ? <span className={`tag dot t-${JOB_LABEL[j.status]?.[0] ?? "gray"}`}>{JOB_LABEL[j.status]?.[1] ?? j.status}</span> : null}
                            </span>
                            {j.status === "done" && j.file_id !== null && (j.attached
                              ? <span className="muted">Terlampir</span>
                              : <form action={attachContentMedia}>
                                  <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="job_id" value={j.id} />
                                  <input type="hidden" name="content_id" value={c.id} /><input type="hidden" name="month" value={m} />
                                  <Submit className="small ghost" pendingText="Melampirkan…">Lampirin</Submit>
                                </form>)}
                          </li>
                        ))}
                      </ul>
                    )}
                    <form action={generateContentMedia} className="ai-vis-form">
                      <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="content_id" value={c.id} />
                      <div className="grid3">
                        <div><label htmlFor={`vk${c.id}`}>Jenis</label>
                          <select id={`vk${c.id}`} name="kind" defaultValue={vidOn && isVideo(c.platform) ? "video" : "image"}>
                            <option value="image">Gambar (±{rp(0.05, kurs)})</option>{vidOn && <option value="video">Video 5 detik (±{rp(1.32, kurs)})</option>}
                          </select></div>
                        <div><label htmlFor={`vr${c.id}`}>Rasio</label>
                          <select id={`vr${c.id}`} name="ratio" defaultValue={defaultRatio(c.platform)}>{RATIOS.map((r) => <option key={r}>{r}</option>)}</select></div>
                        <div><label htmlFor={`vs${c.id}`}>Acuan (opsional)</label>
                          <select id={`vs${c.id}`} name="source_file_id" defaultValue=""><option value="">Tanpa acuan</option>{attImages.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></div>
                      </div>
                      <label htmlFor={`vi${c.id}`}>Arahan tambahan (opsional)</label>
                      <textarea id={`vi${c.id}`} name="instruction" rows={2} maxLength={1000} placeholder="Contoh: flat lay di meja kayu, cahaya pagi" />
                      <div className="row" style={{ marginTop: 10 }}>
                        <Submit className="small" pendingText="Mengirim…" disabled={mediaOver}><Icon name="sparkle" />Buat visual</Submit>
                        <span className="muted gen-note">{mediaOver ? "Pagu generate bulan ini udah habis." : "Dibuat dari ide, caption, dan strategi. Hasilnya nggak langsung jadi lampiran."}</span>
                      </div>
                    </form>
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
          Batas revisi: {p.revision_limit ?? "belum ada"} per konten.
          {overLimit.length > 0 && <b className="overdue"> {overLimit.length} konten lewat batas.</b>}
        </p>
        <div className="row">
          <form action={submitForReview}>
            <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="month" value={m} />
            <button className="small" disabled={!toSubmit}>Kirim {toSubmit} ke klien</button>
          </form>
          <form action={createReviewLink}>
            <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="month" value={m} />
            <button className="small ghost">Bikin link preview</button>
          </form>
          {count("revisi") > 0 && <AskAssistant projectId={p.id} text={`Ringkas revisi konten ${m}.`}>Ringkas {count("revisi")} revisi</AskAssistant>}
        </div>
        {links.length > 0 && (
          <table className="rt" style={{ marginTop: 14 }}>
            <thead><tr><th>Link klien</th><th>Aktif sampai</th><th></th></tr></thead>
            <tbody>
              {links.map((l) => {
                const active = !l.revoked && l.expires_at > now;
                const url = `${proto}://${host}/review/${l.token}`;
                return (
                  <tr key={l.id}>
                    <td className="m-pri">{active ? <input readOnly value={url} aria-label="Link preview" /> : <span className="muted">{l.revoked ? "Dicabut" : "Expired"}</span>}</td>
                    <td data-l="Aktif sampai">{l.expires_at.slice(0, 10)}</td>
                    <td data-l="Cabut" className={active ? "nl" : "nil"}>{active && <form action={revokeReviewLink}><input type="hidden" name="id" value={l.id} /><Submit className="small danger" confirmText="Cabut link ini? Klien nggak bisa buka lagi.">Cabut</Submit></form>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

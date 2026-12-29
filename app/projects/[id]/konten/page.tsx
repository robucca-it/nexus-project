import Link from "next/link";
import { getKurs, rp } from "@/lib/money";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { CONTENT_STATUSES, MAX_FILE_BYTES, isKey } from "@/lib/config";
import { parseCaptionAlts, parseCross, parsePillars, revisionCounts, revisionState } from "@/lib/content";
import { attachmentsFor, previewKind, type Attachment } from "@/lib/files";
import { objectStore } from "@/lib/storage";
import { todayWIB } from "@/lib/util";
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
import { socialAccounts, socialStatus } from "@/lib/social";
import { accountsFor, latestSchedules, mayPublish, networkOf, planPost } from "@/lib/socialSchedule";
import { ScheduleBox } from "@/lib/ui/ScheduleBox";
import { ScheduleTag, wibTime } from "@/lib/ui/ScheduleTag";
import { attachContentMedia, createCrossPost, generateContentMedia } from "./actions";
import { ImagePreview } from "@/lib/ui/ImagePreview";
import {
  createReviewLink, deleteContent,
  revokeReviewLink, saveStrategy, submitForReview, updateContent,
} from "../../../actions";
import { getT } from "@/lib/i18nServer";
import { m, plural } from "@/lib/i18n";

type Project = { id: number; code: string; agency: string; title: string; revision_limit: number | null; client: string; client_id: number };
type Strategy = { brief: string; audience: string | null; tone: string | null; pillars: string; guardrails: string | null; open_questions: string | null; ai_generated: number; updated_at: string };
type Item = {
  id: number; publish_date: string; platform: string; pillar: string | null; idea: string; caption: string | null; status: string;
  ai_generated: number; hook: string | null; script: string | null; caption_alts: string | null; hashtags: string | null;
  cta: string | null; shot_list: string | null; cross_caption: string | null; package_ai: number; revision_todo: string | null;
};
type LinkRow = { id: number; token: string; expires_at: string; revoked: number; created_at: string };
type Feedback = { content_id: number; kind: string; author: string | null; body: string | null; created_at: string };

const isVideo = (platform: string) => /reels|tiktok/i.test(platform);
const RATIOS = ["4:5", "1:1", "9:16", "16:9", "3:4", "4:3"];
const JOB_LABEL: Record<string, [tone: string, label: string]> = {
  queued: ["orange", m("Dalam antrean", "Queued")], running: ["blue", m("Diproses", "Processing")], saving: ["blue", m("Menyimpan", "Saving")], failed: ["red", m("Gagal", "Failed")],
};

/** Kotak kecil di depan nama lampiran: gambar tampil langsung (dimuat hanya saat butirnya dibuka), lainnya berlabel. */
async function Thumb({ f }: { f: Attachment }) {
  const t = await getT();
  const kind = previewKind(f.mime);
  if (kind !== "image") return <span className="att-thumb" aria-hidden="true">{kind === "video" ? "Video" : t("Berkas", "Files")}</span>;
  return <ImagePreview id={f.id} alt={f.name} className="att-thumb" />;
}

export default async function KontenPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.title, p.revision_limit, c.name AS client, p.client_id FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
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
  const social = socialStatus(conn);
  const schedules = latestSchedules(conn, items.map((i) => i.id));
  const canSchedule = social.connected && storageOn && mayPublish(user);
  const socials = canSchedule || schedules.size > 0 ? socialAccounts(conn, user) : [];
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
      <PageHeader wide back={{ href: `/projects/${p.id}`, label: p.title }} title={t("Perencanaan konten", "Content planning")} sub={<><span>{p.client}</span><BrandTag user={user} projectId={p.id} /></>}>
        <FeatureSwitch agency={p.agency} slug="konten" projectId={p.id} />
      </PageHeader>
      <Flash searchParams={searchParams} />

      {/* 1. Riset & strategi */}
      <form className="panel" id="strategi" action={saveStrategy}>
        <input type="hidden" name="project_id" value={p.id} />
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>{t("1 · Strategi & pilar konten", "1 · Content strategy & pillars")}</h2>
          {st?.ai_generated ? <span className="tag ai">{t("draf AI · perlu diperiksa", "AI draft · needs review")}</span> : null}
        </div>
        <label htmlFor="brief">{t("Brief klien", "Client brief")}</label>
        <textarea id="brief" name="brief" rows={5} defaultValue={st?.brief ?? ""} required
          placeholder={t("Tempel panduan, notulen, atau jawaban klien", "Paste guidelines, meeting notes, or client responses")} />
        {st && (
          <>
            <div className="grid2">
              <div><label htmlFor="aud">{t("Audiens", "Audience")}</label><textarea id="aud" name="audience" rows={2} defaultValue={st.audience ?? ""} /></div>
              <div><label htmlFor="tone">Tone of voice</label><textarea id="tone" name="tone" rows={2} defaultValue={st.tone ?? ""} /></div>
            </div>
            <label>{t("Pilar konten (porsi total ", "Content pillars (total share ")}{shareTotal}%{shareTotal !== 100 && pillars.length ? t(", sebaiknya 100%", ", should be 100%") : ""})</label>
            <table className="pil">
              <thead><tr><th>{t("Pilar", "Pillar")}</th><th>{t("Tujuan", "Objective")}</th><th style={{ width: 90 }}>{t("Porsi %", "Share %")}</th></tr></thead>
              <tbody>
                {[...pillars, { name: "", goal: "", share: 0 }].map((x, i) => (
                  <tr key={i}>
                    <td><input name="pillar_name" defaultValue={x.name} placeholder={i === pillars.length ? t("Pilar baru", "New pillar") : ""} aria-label={t("Nama pilar", "Pillar name")} /></td>
                    <td><input name="pillar_goal" defaultValue={x.goal} placeholder={t("Tujuan", "Objective")} aria-label={t("Tujuan pilar", "Pillar objective")} /></td>
                    <td><input name="pillar_share" type="number" min={0} max={100} placeholder="%" defaultValue={x.name ? x.share : ""} aria-label={t("Porsi", "Share")} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="grid2">
              <div><label htmlFor="guard">{t("Hal yang dihindari", "Avoid")}</label><textarea id="guard" name="guardrails" rows={3} defaultValue={st.guardrails ?? ""} /></div>
              <div><label htmlFor="oq">{t("Perlu dikonfirmasi ke klien", "To clarify with the client")}</label><textarea id="oq" name="open_questions" rows={3} defaultValue={st.open_questions ?? ""} /></div>
            </div>
          </>
        )}
        <div className="row fr" style={{ marginTop: 12 }}>
          <button className="ghost">{st ? t("Simpan strategi", "Save strategy") : t("Simpan brief", "Save brief")}</button>
          {st && <AskAssistant projectId={p.id} className="ai" text={t("Susun strategi & pilar konten dari brief yang tersimpan.", "Draft the content strategy & pillars from the saved brief.")}>{pillars.length ? t("Susun ulang", "Redraft") : t("Susun strategi & pilar", "Draft strategy & pillars")}</AskAssistant>}
        </div>
      </form>

      {/* 2. Kalender + paket konten */}
      <div className="panel" id="kalender">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>{t("2 · Kalender & paket konten", "2 · Content calendar & packages")}</h2>
          <form className="row" method="get">
            <input type="month" name="m" defaultValue={m} style={{ width: 180 }} aria-label={t("Bulan", "Month")} />
            <button className="small ghost">{t("Buka", "Open")}</button>
          </form>
        </div>
        <div className="row" style={{ marginTop: 14 }}>
          <AskAssistant projectId={p.id} className="ai" text={t(`Susun kalender konten ${m}${pillars.length ? " sesuai pilar" : ""}. Arahnya: `, `Create the ${m} content calendar${pillars.length ? " based on the pillars" : ""}. Direction: `)}>{t("Susun kalender", "Create calendar")}</AskAssistant>
        </div>
        {!pillars.length && <p className="muted">{t("Belum ada pilar. Susun strategi terlebih dahulu agar kalender selaras.", "No pillars yet. Draft the strategy first so the calendar aligns with it.")}</p>}

        {genOn && <div style={{ marginTop: 12 }}><MediaPoller projectId={p.id} active={activeAi} poll={pollMedia} /></div>}
        <div style={{ marginTop: 16 }}>
          {items.map((c) => {
            const rs = revisionState(revs.get(c.id) ?? 0, p.revision_limit);
            const alts = parseCaptionAlts(c.caption_alts);
            const cross = parseCross(c.cross_caption);
            const fb = feedback.filter((f) => f.content_id === c.id);
            const att = attachments.get(c.id) ?? [];
            const jobs = aiJobs.get(c.id) ?? [];
            const sch = schedules.get(c.id);
            const attImages = att.filter((f) => /^image\/(jpeg|png|webp)$/.test(f.mime));
            return (
              <details key={c.id} id={`c${c.id}`} data-drop={c.idea} className="item" open={openId === c.id}>
                <summary>
                  <span className="d">{c.publish_date.slice(8)}</span>
                  <span className="grow"><b>{c.idea}</b><span className="muted"> · {c.platform}{c.pillar ? ` · ${c.pillar}` : ""}{att.length > 0 ? t(` · ${att.length} lampiran`, ` · ${att.length} ${plural(att.length, "attachment")}`) : ""}</span></span>
                  {c.ai_generated || c.package_ai ? <span className="tag ai">AI</span> : null}
                  {rs.count > 0 && <span className={`tag${rs.over ? " over" : ""}`}>{t(rs.label)}</span>}
                  {sch && (sch.status !== "batal" || sch.error) && (sch.status !== "terbit") && c.status !== "terbit" && <ScheduleTag t={t} status={sch.status}>{sch.status === "terjadwal" || sch.status === "dikirim" ? ` ${wibTime(sch.publish_at, t).split(" ").at(-1)}` : null}</ScheduleTag>}
                  <span className={`tag st-${c.status}`}>{t(isKey(CONTENT_STATUSES, c.status) ? CONTENT_STATUSES[c.status] : c.status)}</span>
                </summary>
                <form action={updateContent} className="body" key={c.status}>
                  <input type="hidden" name="id" value={c.id} />
                  {c.revision_todo && (
                    <div className="todo"><label htmlFor={`rt${c.id}`}>{t("Revisi dari klien", "Client revisions")}</label>
                      <textarea id={`rt${c.id}`} name="revision_todo" rows={3} defaultValue={c.revision_todo} /></div>
                  )}
                  {fb.length > 0 && (
                    <ul className="fb">{fb.map((f, i) => (
                      <li key={i}><b>{f.kind === "setuju" ? t("Disetujui", "Approved") : t("Revisi", "Revision")}</b> {f.author ? t(`oleh ${f.author}`, `by ${f.author}`) : ""} <span className="muted">{f.created_at.slice(0, 16)}</span>{f.body ? <>: {f.body}</> : null}</li>
                    ))}</ul>
                  )}
                  <label htmlFor={`cap${c.id}`}>Caption</label>
                  <textarea id={`cap${c.id}`} name="caption" rows={5} defaultValue={c.caption ?? ""} />
                  {alts.length > 1 && (
                    <details className="alts"><summary className="muted">{alts.length}{t(" variasi caption dari AI (salin yang sesuai ke atas)", " AI caption variations (copy your choice above)")}</summary>
                      {alts.map((a, i) => <pre key={i} className="report">{a}</pre>)}
                    </details>
                  )}
                  <div className="grid2">
                    <div><label htmlFor={`ht${c.id}`}>Hashtag</label><textarea id={`ht${c.id}`} name="hashtags" rows={2} defaultValue={c.hashtags ?? ""} /></div>
                    <div><label htmlFor={`cta${c.id}`}>CTA</label><textarea id={`cta${c.id}`} name="cta" rows={2} defaultValue={c.cta ?? ""} /></div>
                  </div>
                  {isVideo(c.platform) ? (
                    <>
                      <label htmlFor={`hk${c.id}`}>{t("Hook (3 detik pertama)", "Hook (first 3 seconds)")}</label><input id={`hk${c.id}`} name="hook" defaultValue={c.hook ?? ""} />
                      <label htmlFor={`sc${c.id}`}>{t("Naskah video", "Video script")}</label><textarea id={`sc${c.id}`} name="script" rows={5} defaultValue={c.script ?? ""} />
                    </>
                  ) : (
                    <><input type="hidden" name="hook" value={c.hook ?? ""} /><input type="hidden" name="script" value={c.script ?? ""} /></>
                  )}
                  <label htmlFor={`sl${c.id}`}>{t("Daftar pengambilan gambar (satu per baris)", "Shot list (one per line)")}</label>
                  <textarea id={`sl${c.id}`} name="shot_list" rows={4} defaultValue={c.shot_list ?? ""} />
                  {!c.revision_todo && <input type="hidden" name="revision_todo" value="" />}
                  <div className="row fr" style={{ marginTop: 10 }}>
                    <input type="date" name="publish_date" defaultValue={c.publish_date} style={{ width: 160 }} aria-label={t("Tanggal publikasi", "Publish date")} />
                    <input type="hidden" name="status_seen" value={c.status} />
                    <select name="status" defaultValue={c.status} style={{ width: 170 }} aria-label="Status">
                      {Object.entries(CONTENT_STATUSES).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}
                    </select>
                    <button className="small">{t("Simpan", "Save")}</button>
                    <AskAssistant projectId={p.id} text={t(`Lengkapi paket konten id ${c.id} (${c.publish_date}, "${c.idea.slice(0, 80)}").`, `Complete the content package for id ${c.id} (${c.publish_date}, "${c.idea.slice(0, 80)}").`)}>{c.package_ai ? t("Susun ulang paket", "Redraft package") : t("Lengkapi paket", "Complete package")}</AskAssistant>
                    <Submit className="small danger" formAction={deleteContent} formNoValidate confirmText={t(`Hapus "${c.idea}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${c.idea}"? This cannot be undone.`)}>{t("Hapus", "Delete")}</Submit>
                  </div>
                </form>
                {cross && (
                  <form action={createCrossPost} className="body cross">
                    <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="content_id" value={c.id} />
                    <h3>{t(`Caption untuk ${cross.platform}`, `Caption for ${cross.platform}`)}</h3>
                    <pre className="report">{[cross.caption, cross.hashtags].filter(Boolean).join("\n\n")}</pre>
                    <Submit className="small ghost" pendingText={t("Membuat…", "Creating…")}><Icon name="plus" />{t(`Buat konten ${cross.platform}`, `Create ${cross.platform} content`)}</Submit>
                  </form>
                )}
                {(storageOn || att.length > 0) && (
                  <div className="body att" id={`att${c.id}`}>
                    <h3>{t("Lampiran visual", "Visual attachments")}</h3>
                    {att.length > 0 && (
                      <ul className="att-list">
                        {att.map((f) => (
                          <li key={f.id}>
                            <Thumb f={f} />
                            <span className="att-n"><a href={`/files/${f.id}`}>{f.name}</a><span className="muted num">{t.bytes(f.size_bytes)}</span></span>
                            <form action={deleteFile}>
                              <input type="hidden" name="id" value={f.id} /><input type="hidden" name="from" value="konten" />
                              <Submit className="ib danger" aria-label={t(`Hapus lampiran: ${f.name}`, `Delete attachment: ${f.name}`)} title={t("Hapus lampiran", "Delete attachment")} confirmText={t(`Hapus "${f.name}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${f.name}"? This cannot be undone.`)}><Icon name="trash" /></Submit>
                            </form>
                          </li>
                        ))}
                      </ul>
                    )}
                    {storageOn && <FileUpload projectId={p.id} contentId={c.id} maxBytes={MAX_FILE_BYTES} latestId={att.at(-1)?.id ?? 0} label={t("Lampirkan visual", "Attach visual")}
                      hint={t("Gambar atau video.", "Image or video.")} />}
                  </div>
                )}
                {(sch || (canSchedule && networkOf(c.platform))) && <ScheduleBox t={t} c={c} projectId={p.id} schedule={sch} plan={planPost(c, att)} accounts={accountsFor(socials, p.client_id, c.platform)}
                  all={socials} admin={canSchedule} superAdmin={isSuperAdmin(user)} expiresAt={social.expiresAt} />}
                {genOn && (
                  <div className="body ai-vis" id={`ai${c.id}`}>
                    <h3>{t("Visual AI", "AI visuals")}</h3>
                    {jobs.length > 0 && (
                      <ul className="att-list">
                        {jobs.map((j) => (
                          <li key={j.id}>
                            {j.file_id !== null
                              ? (j.kind === "image"
                                ? <ImagePreview id={j.file_id} alt={t(`Gambar AI #${j.id}`, `AI image #${j.id}`)} className="att-thumb" />
                                : <a href={`/files/${j.file_id}`} className="att-thumb">Video</a>)
                              : <span className="att-thumb" aria-hidden="true">{j.kind === "image" ? t("Gambar", "Image") : "Video"}</span>}
                            <span className="att-n">
                              {j.file_id !== null ? (j.kind === "image" ? <ImagePreview id={j.file_id} alt={t(`Gambar AI #${j.id}`, `AI image #${j.id}`)} className="txt">{t("Gambar AI #", "AI image #")}{j.id}</ImagePreview> : <a href={`/files/${j.file_id}`}>{t("Video AI #", "AI video #")}{j.id}</a>) : <span>{j.kind === "image" ? t("Gambar", "Image") : "Video"} AI #{j.id}</span>}
                              {j.status === "failed" ? <span className="gen-err">{j.error ? t(j.error) : t("Gagal", "Failed")}</span> : j.status !== "done" ? <span className={`tag dot t-${JOB_LABEL[j.status]?.[0] ?? "gray"}`}>{t(JOB_LABEL[j.status]?.[1] ?? j.status)}</span> : null}
                            </span>
                            {j.status === "done" && j.file_id !== null && (j.attached
                              ? <span className="muted">{t("Terlampir", "Attached")}</span>
                              : <form action={attachContentMedia}>
                                  <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="job_id" value={j.id} />
                                  <input type="hidden" name="content_id" value={c.id} /><input type="hidden" name="month" value={m} />
                                  <Submit className="small ghost" pendingText={t("Melampirkan…", "Attaching…")}>{t("Lampirkan", "Attach")}</Submit>
                                </form>)}
                          </li>
                        ))}
                      </ul>
                    )}
                    <form action={generateContentMedia} className="ai-vis-form">
                      <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="content_id" value={c.id} />
                      <div className="grid3">
                        <div className="w8"><label htmlFor={`vk${c.id}`}>{t("Jenis", "Type")}</label>
                          <select id={`vk${c.id}`} name="kind" defaultValue={vidOn && isVideo(c.platform) ? "video" : "image"}>
                            <option value="image">{t("Gambar (±", "Image (±")}{rp(0.05, kurs)})</option>{vidOn && <option value="video">{t("Video 5 detik (±", "5-second video (±")}{rp(1.32, kurs)})</option>}
                          </select></div>
                        <div className="w4"><label htmlFor={`vr${c.id}`}>{t("Rasio", "Aspect ratio")}</label>
                          <select id={`vr${c.id}`} name="ratio" defaultValue={defaultRatio(c.platform)}>{RATIOS.map((r) => <option key={r}>{r}</option>)}</select></div>
                        <div><label htmlFor={`vs${c.id}`}>{t("Acuan (opsional)", "Reference (optional)")}</label>
                          <select id={`vs${c.id}`} name="source_file_id" defaultValue=""><option value="">{t("Tanpa acuan", "No reference")}</option>{attImages.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></div>
                      </div>
                      <label htmlFor={`vi${c.id}`}>{t("Arahan tambahan (opsional)", "Additional direction (optional)")}</label>
                      <textarea id={`vi${c.id}`} name="instruction" rows={2} maxLength={1000} placeholder={t("Contoh: flat lay di meja kayu, cahaya pagi", "Example: flat lay on a wooden table, morning light")} />
                      <div className="row" style={{ marginTop: 10 }}>
                        <Submit className="small" pendingText={t("Mengirim…", "Sending…")} disabled={mediaOver}><Icon name="sparkle" />{t("Buat visual", "Generate visual")}</Submit>
                        <span className="muted gen-note">{mediaOver ? t("Batas anggaran media bulan ini telah tercapai.", "This month's media budget limit has been reached.") : t("Dibuat dari ide, caption, dan strategi. Hasil tidak otomatis dilampirkan.", "Generated from the idea, caption, and strategy. Results are not attached automatically.")}</span>
                      </div>
                    </form>
                  </div>
                )}
              </details>
            );
          })}
          {items.length === 0 && <p className="muted">{t("Belum ada konten bulan ", "No content for ")}{m}.</p>}
        </div>
      </div>

      {/* 3. Approval klien */}
      <div className="panel" id="approval">
        <h2>{t("3 · Persetujuan klien", "3 · Client approval")}</h2>
        <p className="row">
          {Object.entries(CONTENT_STATUSES).map(([k, v]) => <span key={k} className={`tag st-${k}`}>{t(v)} {count(k)}</span>)}
        </p>
        <p className="muted">
          {t("Batas revisi: ", "Revision limit: ")}{p.revision_limit ?? t("belum ditentukan", "not set")}{t(" per konten.", " per content item.")}
          {overLimit.length > 0 && <b className="overdue"> {overLimit.length}{t(" konten melebihi batas.", overLimit.length === 1 ? " content item over the limit." : " content items over the limit.")}</b>}
        </p>
        <div className="row">
          <form action={submitForReview}>
            <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="month" value={m} />
            <button className="small" disabled={!toSubmit}>{t("Kirim ", "Send ")}{toSubmit}{t(" ke klien", " to client")}</button>
          </form>
          <form action={createReviewLink}>
            <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="month" value={m} />
            <button className="small ghost">{t("Buat tautan pratinjau", "Create preview link")}</button>
          </form>
          {count("revisi") > 0 && <AskAssistant projectId={p.id} text={t(`Ringkas revisi konten ${m}.`, `Summarize content revisions for ${m}.`)}>{t("Ringkas ", "Summarize ")}{count("revisi")}{t(" revisi", count("revisi") === 1 ? " revision" : " revisions")}</AskAssistant>}
        </div>
        {links.length > 0 && (
          <table className="rt" style={{ marginTop: 14 }}>
            <thead><tr><th>{t("Tautan klien", "Client link")}</th><th>{t("Berlaku hingga", "Valid until")}</th><th></th></tr></thead>
            <tbody>
              {links.map((l) => {
                const active = !l.revoked && l.expires_at > now;
                const url = `${proto}://${host}/review/${l.token}`;
                return (
                  <tr key={l.id}>
                    <td className="m-pri">{active ? <input readOnly value={url} aria-label={t("Tautan pratinjau", "Preview link")} /> : <span className="muted">{l.revoked ? t("Dicabut", "Revoked") : t("Kedaluwarsa", "Expired")}</span>}</td>
                    <td data-l={t("Berlaku hingga", "Valid until")}>{l.expires_at.slice(0, 10)}</td>
                    <td data-l={t("Cabut", "Revoke")} className={active ? "nl" : "nil"}>{active && <form action={revokeReviewLink}><input type="hidden" name="id" value={l.id} /><Submit className="small danger" confirmText={t("Cabut tautan ini? Klien tidak akan dapat membukanya lagi.", "Revoke this link? The client will no longer be able to open it.")}>{t("Cabut", "Revoke")}</Submit></form>}</td>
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

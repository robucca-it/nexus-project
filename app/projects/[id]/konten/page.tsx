import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { isMonth, shiftMonth } from "@/lib/calendar";
import { db } from "@/lib/db";
import { CONTENT_STATUSES, MAX_FILE_BYTES, isKey } from "@/lib/config";
import { revisionCounts, revisionState } from "@/lib/content";
import { attachmentsFor, previewKind, type Attachment } from "@/lib/files";
import { objectStore } from "@/lib/storage";
import { todayWIB } from "@/lib/util";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { BrandTag } from "@/lib/ui/BrandTag";
import { AddContent, ContentFields, CopyLink, VISUAL_ACCEPT } from "@/lib/ui/ContentForm";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { FileUpload } from "@/lib/ui/FileUpload";
import { FeatureSwitch } from "@/lib/ui/FeatureSwitch";
import { ImagePreview } from "@/lib/ui/ImagePreview";
import { ScheduleBox } from "@/lib/ui/ScheduleBox";
import { ScheduleTag, wibTime } from "@/lib/ui/ScheduleTag";
import { socialAccounts, socialStatus } from "@/lib/social";
import { ACTIVE, accountsFor, latestSchedules, mayPublish, networkOf, planPost, postText } from "@/lib/socialSchedule";
import { deleteFile } from "@/app/files/actions";
import { deleteContent, revokeReviewLink } from "../../../actions";
import { saveGuide, sendMonth, updateContent } from "./actions";
import { getT } from "@/lib/i18nServer";
import { plural } from "@/lib/i18n";

type Project = { id: number; agency: string; title: string; revision_limit: number | null; client: string; client_id: number };
type Guide = { brief: string; audience: string | null; tone: string | null; guardrails: string | null };
type Item = {
  id: number; publish_date: string; platform: string; pillar: string | null; idea: string; caption: string | null; hashtags: string | null; status: string;
  hook: string | null; script: string | null; cta: string | null; shot_list: string | null; revision_todo: string | null;
};
type Feedback = { content_id: number; kind: string; author: string | null; body: string | null; created_at: string };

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
    .prepare("SELECT p.id, p.agency, p.title, p.revision_limit, c.name AS client, p.client_id FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as Project | undefined;
  if (!p || p.agency !== "NRT" || !canAccess(user, p.agency)) notFound();

  const today = todayWIB();
  const month = isMonth(sp.m) ? sp.m : today.slice(0, 7);
  const openId = typeof sp.open === "string" ? Number(sp.open) : null;
  const url = (m: string) => `/projects/${p.id}/konten?m=${m}`;

  const guide = conn.prepare("SELECT brief, audience, tone, guardrails FROM content_strategies WHERE project_id=?").get(p.id) as Guide | undefined;
  const items = conn
    .prepare("SELECT * FROM content_items WHERE project_id=? AND substr(publish_date,1,7)=? ORDER BY publish_date, id")
    .all(p.id, month) as Item[];
  const ids = items.map((i) => i.id);
  const revs = revisionCounts(conn, ids);
  const attachments = attachmentsFor(conn, p.id, ids);
  const storageOn = objectStore() !== null;
  const social = socialStatus(conn);
  const schedules = latestSchedules(conn, ids);
  const canSchedule = social.connected && storageOn && mayPublish(user);
  const socials = canSchedule || schedules.size > 0 ? socialAccounts(conn, user) : [];
  const feedback = items.length
    ? (conn
        .prepare(
          `SELECT content_id, kind, author, body, created_at FROM content_feedback
           WHERE content_id IN (SELECT value FROM json_each(?)) ORDER BY id`,
        )
        .all(JSON.stringify(ids)) as Feedback[])
    : [];
  const links = conn
    .prepare("SELECT id, token, expires_at FROM review_links WHERE project_id=? AND month=? AND revoked=0 AND expires_at>? ORDER BY id DESC")
    .all(p.id, month, new Date().toISOString()) as { id: number; token: string; expires_at: string }[];
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const linkUrl = (token: string) => `${proto}://${host}/review/${token}`;
  const toSend = items.filter((i) => i.status === "draf" || i.status === "revisi").length;

  return (
    <>
      <PageHeader wide back={{ href: `/projects/${p.id}`, label: p.title }} title={t("Perencanaan konten", "Content planning")} sub={<><span>{p.client}</span><BrandTag user={user} projectId={p.id} /></>}>
        <FeatureSwitch agency={p.agency} slug="konten" projectId={p.id} />
      </PageHeader>
      <Flash searchParams={searchParams} />

      <details className="disc" id="baru" data-drop={t("Visual konten baru", "Visual for new content")} open={sp.baru === "1" || items.length === 0}>
        <summary><Icon name="plus" />{t("Tambah konten", "Add content")}</summary>
        <AddContent key={month} projectId={p.id} date={month === today.slice(0, 7) ? today : `${month}-01`} maxBytes={MAX_FILE_BYTES} storage={storageOn} />
      </details>

      <div className="panel" id="kalender">
        <div className="row kt-h">
          <h2>{t.month(month)}</h2>
          <div className="chipx" role="group" aria-label={t("Pindah bulan", "Change month")}>
            <Link href={url(shiftMonth(month, -1))} aria-label={t("Bulan sebelumnya", "Previous month")} title={t("Bulan sebelumnya", "Previous month")}><Icon name="back" /></Link>
            <Link href={url(today.slice(0, 7))} className="now">{t("Bulan ini", "This month")}</Link>
            <Link href={url(shiftMonth(month, 1))} aria-label={t("Bulan berikutnya", "Next month")} title={t("Bulan berikutnya", "Next month")}><Icon name="chevron" /></Link>
          </div>
        </div>
        {links.map((l) => (
          <div className="kt-link" key={l.id}>
            <input readOnly value={linkUrl(l.token)} aria-label={t("Tautan klien", "Client link")} />
            <CopyLink url={linkUrl(l.token)} className="small ghost" />
            <form action={revokeReviewLink}><input type="hidden" name="id" value={l.id} /><Submit className="small danger" confirmText={t("Cabut tautan ini? Klien tidak akan dapat membukanya lagi.", "Revoke this link? The client will no longer be able to open it.")}>{t("Cabut", "Revoke")}</Submit></form>
            <span className="muted">{t(`Tautan klien, berlaku hingga ${t.date(l.expires_at.slice(0, 10))}.`, `Client link, valid until ${t.date(l.expires_at.slice(0, 10))}.`)}</span>
          </div>
        ))}
        {items.length === 0 && <Empty title={t("Belum ada konten bulan ini", "No content this month")} />}
        {items.map((c) => {
          const rs = revisionState(revs.get(c.id) ?? 0, p.revision_limit);
          const fb = feedback.filter((f) => f.content_id === c.id);
          const att = attachments.get(c.id) ?? [];
          const sch = schedules.get(c.id);
          const text = postText(c);
          const active = !!sch && (ACTIVE as readonly string[]).includes(sch.status);
          const notes = [[t("Hook", "Hook"), c.hook], [t("Naskah video", "Video script"), c.script], ["CTA", c.cta], [t("Daftar pengambilan gambar", "Shot list"), c.shot_list], [t("Daftar revisi", "Revision list"), c.revision_todo]].filter((x): x is [string, string] => !!x[1]);
          return (
            <details key={c.id} id={`c${c.id}`} data-drop={c.idea} className="item" open={openId === c.id}>
              <summary>
                <span className="d">{c.publish_date.slice(8)}</span>
                <span className="grow"><b>{c.idea}</b><span className="muted"> · {c.platform}{att.length > 0 ? t(` · ${att.length} visual`, ` · ${att.length} ${plural(att.length, "visual")}`) : ""}</span></span>
                {rs.count > 0 && <span className={`tag${rs.over ? " over" : ""}`}>{t(rs.label)}</span>}
                {sch && (sch.status !== "batal" || sch.error) && (sch.status !== "terbit") && c.status !== "terbit" && <ScheduleTag t={t} status={sch.status}>{sch.status === "terjadwal" || sch.status === "dikirim" ? ` ${wibTime(sch.publish_at, t).split(" ").at(-1)}` : null}</ScheduleTag>}
                <span className={`tag st-${c.status}`}>{t(isKey(CONTENT_STATUSES, c.status) ? CONTENT_STATUSES[c.status] : c.status)}</span>
              </summary>
              {fb.length > 0 && (
                <ul className="body fb">{fb.map((f, i) => (
                  <li key={i}><b>{f.kind === "setuju" ? t("Disetujui", "Approved") : t("Revisi", "Revision")}</b> {f.author ? t(`oleh ${f.author}`, `by ${f.author}`) : ""} <span className="muted">{wibTime(`${f.created_at.replace(" ", "T")}Z`, t)}</span>{f.body ? <>: {f.body}</> : null}</li>
                ))}</ul>
              )}
              {(storageOn || att.length > 0) && (
                <div className="body att" id={`att${c.id}`}>
                  {att.length > 0 && (
                    <ul className="att-list">
                      {att.map((f) => (
                        <li key={f.id}>
                          <Thumb f={f} />
                          <span className="att-n"><a href={`/files/${f.id}`}>{f.name}</a><span className="muted num">{t.bytes(f.size_bytes)}</span></span>
                          <form action={deleteFile}>
                            <input type="hidden" name="id" value={f.id} /><input type="hidden" name="from" value="konten" />
                            <Submit className="ib danger" aria-label={t(`Hapus visual: ${f.name}`, `Delete visual: ${f.name}`)} title={t("Hapus visual", "Delete visual")} confirmText={t(`Hapus "${f.name}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${f.name}"? This cannot be undone.`)}><Icon name="trash" /></Submit>
                          </form>
                        </li>
                      ))}
                    </ul>
                  )}
                  {storageOn && <FileUpload projectId={p.id} contentId={c.id} maxBytes={MAX_FILE_BYTES} latestId={att.at(-1)?.id ?? 0} accept={VISUAL_ACCEPT} label={t("Tambah visual", "Add visual")} hint={t("Gambar atau video.", "Image or video.")} />}
                </div>
              )}
              <form action={updateContent} className="body" key={[c.status, c.publish_date, c.platform, c.idea, text].join("|")}>
                <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="content_id" value={c.id} /><input type="hidden" name="id" value={c.id} />
                <input type="hidden" name="status_seen" value={c.status} />
                <ContentFields projectId={p.id} n={String(c.id)} idea={c.idea} date={c.publish_date} platform={c.platform} caption={text} />
                {/* Simpan harus tombol pertama: itu yang ditekan browser saat Enter di kolom isian. */}
                <div className="row kt-act">
                  <Submit className={c.status === "disetujui" || c.status === "terbit" ? "small" : "small ghost"}>{t("Simpan", "Save")}</Submit>
                  {["ide", "draf", "revisi", "review_klien"].includes(c.status) && <Submit className="small ghost" name="to" value="disetujui">{t("Tandai disetujui", "Mark as approved")}</Submit>}
                  {c.status === "disetujui" && !active && <Submit className="small ghost" name="to" value="terbit">{t("Tandai dipublikasikan", "Mark as published")}</Submit>}
                  {["review_klien", "disetujui", "terbit"].includes(c.status) && !active && <Submit className="small ghost" name="to" value="draf">{t("Kembalikan ke draf", "Return to draft")}</Submit>}
                  {["ide", "draf", "revisi"].includes(c.status) && <Submit className="small" name="to" value="review_klien">{t("Kirim ke klien", "Send to client")}</Submit>}
                  {c.status === "review_klien" && (links[0] ? <CopyLink url={linkUrl(links[0].token)} /> : <Submit className="small" name="to" value="review_klien">{t("Buat tautan klien", "Create client link")}</Submit>)}
                  <span className="grow" />
                  <Submit className="small danger" formAction={deleteContent} formNoValidate confirmText={t(`Hapus "${c.idea}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${c.idea}"? This cannot be undone.`)}>{t("Hapus", "Delete")}</Submit>
                </div>
              </form>
              {(sch || (canSchedule && networkOf(c.platform))) && <ScheduleBox t={t} c={c} projectId={p.id} schedule={sch} plan={planPost(c, att)} accounts={accountsFor(socials, p.client_id, c.platform)}
                all={socials} admin={canSchedule} superAdmin={isSuperAdmin(user)} expiresAt={social.expiresAt} />}
              {notes.length > 0 && (
                <details className="body kt-old"><summary className="muted">{t("Catatan lama", "Earlier notes")}</summary>
                  <dl>{notes.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
                </details>
              )}
            </details>
          );
        })}
        {toSend > 1 && (
          <form action={sendMonth} className="row fr" style={{ marginTop: 14 }}>
            <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="month" value={month} />
            <Submit className="small ghost">{t(`Kirim ${toSend} konten ke klien`, `Send ${toSend} content items to client`)}</Submit>
          </form>
        )}
      </div>

      <details className="disc chev" id="arahan">
        <summary><Icon name="chevron" />{t("Arahan caption untuk Sora", "Caption guidance for Sora")}<span className="muted">{t("Opsional", "Optional")}</span></summary>
        <form className="disc-b" action={saveGuide} key={JSON.stringify(guide ?? null)}>
          <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="month" value={month} />
          <div className="grid2">
            <div><label htmlFor="g-b">{t("Tentang klien", "About the client")}</label><textarea id="g-b" name="brief" rows={4} maxLength={8000} defaultValue={guide?.brief ?? ""} /></div>
            <div><label htmlFor="g-a">{t("Audiens", "Audience")}</label><textarea id="g-a" name="audience" rows={4} maxLength={1000} defaultValue={guide?.audience ?? ""} /></div>
            <div><label htmlFor="g-t">{t("Gaya bahasa", "Tone of voice")}</label><textarea id="g-t" name="tone" rows={3} maxLength={500} defaultValue={guide?.tone ?? ""} /></div>
            <div><label htmlFor="g-g">{t("Hal yang dihindari", "Avoid")}</label><textarea id="g-g" name="guardrails" rows={3} maxLength={2000} defaultValue={guide?.guardrails ?? ""} /></div>
          </div>
          <div className="row fr" style={{ marginTop: 14 }}><Submit className="small">{t("Simpan", "Save")}</Submit></div>
        </form>
      </details>
    </>
  );
}

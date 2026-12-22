import { notFound } from "next/navigation";
import { after } from "next/server";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { activeJobs, availableModels, imageOn, listJobs, MAX_PROMPT, mediaModel, mediaUsage, sourceImages, syncJobs, type MediaJob } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { objectStore } from "@/lib/storage";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { MediaForm, MediaPoller } from "@/lib/ui/MediaForm";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { BrandTag } from "@/lib/ui/BrandTag";
import { Icon } from "@/lib/ui/Icon";
import { ScrollEnd } from "@/lib/ui/ScrollEnd";
import { Submit } from "@/lib/ui/Submit";
import { cancel, generate, pollMedia } from "./actions";
import { FeatureSwitch } from "@/lib/ui/FeatureSwitch";
import { ImagePreview } from "@/lib/ui/ImagePreview";
import { GenLoading } from "@/lib/ui/GenLoading";
import { getT } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

const WAIT: Partial<Record<MediaJob["status"], string>> = { queued: m("Dalam antrean…", "Queued…"), running: m("Sedang dibuat…", "Generating…"), saving: m("Menyimpan…", "Saving…") };

export default async function GeneratePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const { id } = await params;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as { id: number; code: string; agency: string; title: string; client: string } | undefined;
  if (!p || !canAccess(user, p.agency)) notFound();
  const store = objectStore();
  const provider = mediaProvider();
  const on = store !== null && imageOn(provider);
  const usage = mediaUsage(conn);
  const jobs = listJobs(conn, p.id);
  const active = activeJobs(conn, p.id);
  // Job proyek lain yang halamannya tidak sedang dibuka ikut dimajukan di sini, setelah jawaban terkirim.
  if (on && provider) after(() => syncJobs(conn, store, provider, null, 4).catch((e) => console.error("[media] sapuan gagal:", e)));

  return (
    <>
      <PageHeader wide back={{ href: `/projects/${p.id}`, label: p.title }} title={t("Pembuatan media", "Media generation")} icon="sparkle"
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>}>
        {!on && <FeatureSwitch agency={p.agency} slug="generate" projectId={p.id} />}
      </PageHeader>
      <Flash searchParams={searchParams} errorsOnly />

      {!on ? (
        <div className="panel">
          <Empty title={t("Fitur pembuatan media belum aktif", "Media generation is not enabled")}>
            {isSuperAdmin(user)
              ? <>{store === null ? t("Penyimpanan (S3_*) belum aktif. ", "Storage (S3_*) is not enabled. ") : ""}{!imageOn(provider) ? t("GEMINI_API_KEY atau HF_CREDENTIALS belum diatur.", "GEMINI_API_KEY or HF_CREDENTIALS is not set.") : ""}</>
              : t("Hubungi super admin untuk mengaktifkannya.", "Contact a super admin to enable it.")}
          </Empty>
        </div>
      ) : (
        <section className="panel mbc room" aria-label={t("Pembuatan media", "Media generation")}>
          <div className="room-top"><BrandTag user={user} projectId={p.id} pill /></div>
          <div className="chat-log mbc-log">
            {jobs.length === 0 && (
              <div className="empty mbc-empty">
                <Icon name="sparkle" />
                <b>{t("Belum ada hasil", "No results yet")}</b>
                <span className="muted">{t("Tulis deskripsi gambar di bawah.", "Describe an image below.")}</span>
              </div>
            )}
            {[...jobs].reverse().map((j) => <Job key={j.id} j={j} projectId={p.id} />)}
            <MediaPoller projectId={p.id} active={active} poll={pollMedia} />
            <ScrollEnd n={jobs.length} />
          </div>
          <div className="mbc-box">
            {usage.over && <div className="alert err">{t("Batas anggaran bulan ini telah tercapai.", "This month's budget limit has been reached.")}</div>}
            <MediaForm action={generate} projectId={p.id} models={availableModels(provider).flatMap(({ key, label, kind, source, ratios, durations, audio, note }) => (kind === "model" ? [] : [{ key, label, kind, source, ratios, durations, audio, note }]))} images={sourceImages(conn, p.id)} maxPrompt={MAX_PROMPT} disabled={usage.over}
              projectSwitch={<FeatureSwitch agency={p.agency} slug="generate" projectId={p.id} icon />} />
          </div>
        </section>
      )}
    </>
  );
}

async function Job({ j, projectId }: { j: MediaJob; projectId: number }) {
  const t = await getT();
  const m = mediaModel(j.model);
  const meta = [t(m?.label ?? j.model), j.params.ratio, j.params.duration ? t(`${j.params.duration} detik`, `${j.params.duration} seconds`) : null, j.params.audio ? t("dengan suara", "with audio") : null, j.source_name ? t(`acuan: ${j.source_name}`, `reference: ${j.source_name}`) : null].filter(Boolean).join(" · ");
  const wait = WAIT[j.status];
  return (
    <>
      <div className="msg user" id={`g${j.id}`}>
        <div className="body">{j.prompt}<span className="mbc-src">{"\n"}{meta}</span></div>
      </div>
      <div className="msg assistant">
        {j.file_id !== null ? (
          <div className="body mbc-media">
            {j.kind === "image"
              ? <ImagePreview id={j.file_id} alt={t(`Hasil: ${j.prompt.slice(0, 80)}`, `Result: ${j.prompt.slice(0, 80)}`)} className="mbc-img" />
              : <video className="mbc-vid" src={`/files/${j.file_id}`} controls preload="metadata" playsInline />}
            {j.kind !== "image" && <div className="mbc-act"><a className="btn ghost small" href={`/files/${j.file_id}`}>{t("Unduh", "Download")}</a></div>}
          </div>
        ) : wait ? (
          <div className="body mbc-media">
            <GenLoading ratio={j.params.ratio} label={t(wait)}>
              {(j.status === "queued" || j.status === "running") && (
                <form action={cancel}>
                  <input type="hidden" name="project_id" value={projectId} /><input type="hidden" name="id" value={j.id} />
                  <Submit className="small ghost" pendingText={t("Membatalkan…", "Cancelling…")}>{t("Batalkan", "Cancel")}</Submit>
                </form>
              )}
            </GenLoading>
          </div>
        ) : j.status === "failed" ? (
          <div className="body mbc-err">{t("Gagal: ", "Failed: ")}{j.error ? t(j.error) : t("tanpa keterangan", "no details")}</div>
        ) : (
          <div className="body muted">{j.status === "cancelled" ? t("Dibatalkan", "Cancelled") : t("File sudah dihapus", "File has been deleted")}</div>
        )}
      </div>
    </>
  );
}

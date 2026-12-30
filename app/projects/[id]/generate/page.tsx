import { Fragment } from "react";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { MAX_FILE_BYTES } from "@/lib/config";
import { db } from "@/lib/db";
import { activeJobs, availableModels, defaultModel, imageOn, listJobs, MAX_PROMPT, mediaModel, mediaUsage, sourceImages, sourcePair, syncJobs, type MediaJob } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { objectStore } from "@/lib/storage";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { MediaForm, MediaPoller } from "@/lib/ui/MediaForm";
import { Empty } from "@/lib/ui/Page";
import { Bubble, ChatDay } from "@/lib/ui/Bubble";
import { ChatRoom } from "@/lib/ui/ChatRoom";
import { brandChoices } from "@/lib/mediaBrand";
import { BrandTag } from "@/lib/ui/BrandTag";
import { ParticleRing } from "@/lib/ui/ParticleRing";
import { ScrollEnd } from "@/lib/ui/ScrollEnd";
import { Submit } from "@/lib/ui/Submit";
import { cancel, editMarked, generate, pollMedia } from "./actions";
import { ProjectRooms } from "@/lib/ui/FeatureSwitch";
import { ImagePreview } from "@/lib/ui/ImagePreview";
import { GenLoading } from "@/lib/ui/GenLoading";
import { getT } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

const WAIT: Partial<Record<MediaJob["status"], string>> = { queued: m("Dalam antrean…", "Queued…"), running: m("Cooking", "Cooking"), saving: m("Menyimpan…", "Saving…") };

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

  const title = t("Pembuatan media", "Media generation");
  const feed = [...jobs].reverse();
  const canMark = on && !usage.over && defaultModel(provider, "image", true) !== undefined;
  return (
    <ChatRoom title={title} feature={title} label={p.title} pick={t("Ganti proyek", "Switch project")} icon="projects" list={<ProjectRooms agency={p.agency} slug="generate" projectId={p.id} />}
      note={<BrandTag user={user} projectId={p.id} />} back={{ href: `/projects/${p.id}`, label: p.title }} alerts={<Flash searchParams={searchParams} errorsOnly />}>
      <div className="chat">
        <div className="chat-log">
          {!on ? (
            <Empty title={t("Fitur pembuatan media belum aktif", "Media generation is not enabled")}>
              {isSuperAdmin(user)
                ? <>{store === null ? t("Penyimpanan (S3_*) belum aktif. ", "Storage (S3_*) is not enabled. ") : ""}{!imageOn(provider) ? t("GEMINI_API_KEY atau HF_CREDENTIALS belum diatur.", "GEMINI_API_KEY or HF_CREDENTIALS is not set.") : ""}</>
                : t("Hubungi super admin untuk mengaktifkannya.", "Contact a super admin to enable it.")}
            </Empty>
          ) : (
            <>
              {feed.length === 0 && (
                <ParticleRing icon="sparkle" title={t("Belum ada hasil", "No results yet")}
                  text={t("Tulis deskripsi atau unggah gambar di bawah.", "Write a description or upload an image below.")} />
              )}
              {feed.map((j, i) => (
                <Fragment key={j.id}>
                  {j.created_on !== feed[i - 1]?.created_on && <ChatDay>{t.day(j.created_on)}</ChatDay>}
                  <Job j={j} projectId={p.id} me={user.id} canMark={canMark} />
                </Fragment>
              ))}
              <MediaPoller projectId={p.id} active={active} poll={pollMedia} />
            </>
          )}
          <ScrollEnd n={jobs.length} />
        </div>
        {on && usage.over && <div className="alert err">{t("Batas anggaran bulan ini telah tercapai.", "This month's budget limit has been reached.")}</div>}
        {on && <MediaForm action={generate} projectId={p.id} models={availableModels(provider).flatMap((row) => {
          const { key, label, kind, source, ratios, durations, audio, note } = row;
          return kind === "model" ? [] : [{ key, label, kind, source, pair: sourcePair(row), ratios, durations, audio, note }];
        })} brands={brandChoices(conn, user, p.id)} images={sourceImages(conn, p.id)} maxBytes={MAX_FILE_BYTES} sent={jobs[0]?.id ?? 0} maxPrompt={MAX_PROMPT} disabled={usage.over} />}
      </div>
    </ChatRoom>
  );
}

async function Job({ j, projectId, me, canMark }: { j: MediaJob; projectId: number; me: number; canMark: boolean }) {
  const t = await getT();
  const meta = [j.params.marked ? t("bagian yang ditandai", "marked area") : null, j.params.ratio, j.params.duration ? t(`${j.params.duration} detik`, `${j.params.duration} seconds`) : null, j.params.audio ? t("dengan suara", "with audio") : null, j.source_name ? t(`acuan: ${j.source_name}`, `reference: ${j.source_name}`) : null, j.brand ? `brand ${j.brand}` : null].filter(Boolean).join(" · ");
  const wait = WAIT[j.status];
  const asked = j.request ?? j.prompt;
  const ai = { name: mediaModel(j.model)?.name ?? j.model, ai: true, time: j.finished_time };
  return (
    <>
      <Bubble id={`g${j.id}`} name={j.user ?? t("Akun dihapus", "Deleted account")} photo={j.photo} mine={j.user_id === me} time={j.created_time} dateTime={`${j.created_on}T${j.created_time}`}
        text={<>{asked}{meta && <span className="msg-sub">{"\n"}{meta}</span>}</>} />
      {j.file_id !== null ? (
        j.kind === "image"
          ? <Bubble {...ai} media={<ImagePreview id={j.file_id} alt={t(`Hasil: ${asked.slice(0, 80)}`, `Result: ${asked.slice(0, 80)}`)} className="msg-img" svg mark={canMark ? { projectId, action: editMarked } : undefined} />} />
          : <Bubble {...ai} media={<video className="msg-vid" src={`/files/${j.file_id}`} controls preload="metadata" playsInline />} text={<a href={`/files/${j.file_id}`}>{t("Unduh", "Download")}</a>} />
      ) : wait ? (
        <Bubble {...ai} time={null} media={
          <GenLoading label={t(wait)}>
            {(j.status === "queued" || j.status === "running") && (
              <form action={cancel}>
                <input type="hidden" name="project_id" value={projectId} /><input type="hidden" name="id" value={j.id} />
                <Submit className="small ghost" pendingText={t("Membatalkan…", "Cancelling…")}>{t("Batalkan", "Cancel")}</Submit>
              </form>
            )}
          </GenLoading>
        } />
      ) : j.status === "failed" ? (
        <Bubble {...ai} text={<span className="msg-err">{t("Gagal: ", "Failed: ")}{j.error ? t(j.error) : t("tanpa keterangan", "no details")}</span>} />
      ) : (
        <Bubble {...ai} text={<span className="msg-sub">{j.status === "cancelled" ? t("Dibatalkan", "Cancelled") : t("File sudah dihapus", "File has been deleted")}</span>} />
      )}
    </>
  );
}

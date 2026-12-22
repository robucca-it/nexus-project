import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { MAX_FILE_BYTES } from "@/lib/config";
import { db } from "@/lib/db";
import { boardFeed, boardImages, type FeedEntry } from "@/lib/moodboard";
import { imageOn, mediaUsage } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { objectStore } from "@/lib/storage";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { FileUpload } from "@/lib/ui/FileUpload";
import { Icon } from "@/lib/ui/Icon";
import { MediaPoller } from "@/lib/ui/MediaForm";
import { PageHeader } from "@/lib/ui/Page";
import { BrandTag } from "@/lib/ui/BrandTag";
import { ScrollEnd } from "@/lib/ui/ScrollEnd";
import { Submit } from "@/lib/ui/Submit";
import { AskAssistant } from "@/lib/ui/AskAssistant";
import { FeatureSwitch } from "@/lib/ui/FeatureSwitch";
import { deleteFile } from "../../../files/actions";
import { pollMedia } from "../generate/actions";
import { removeNote, sendBoard } from "./actions";
import { ImagePreview } from "@/lib/ui/ImagePreview";
import { GenLoading } from "@/lib/ui/GenLoading";
import { IconSelect } from "@/lib/ui/IconSelect";
import { BoardAttach } from "@/lib/ui/BoardAttach";
import { TypingTextarea } from "@/lib/ui/TypingTextarea";
import { getT } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

// Rasio yang didukung Nano Banana 3 (lib/media.ts); Seedream tanpa 4:5 (jatuh ke 9:16). Diabaikan bila memakai gambar acuan.
// Contoh arahan yang "diketik" bergantian di kotak tulis saat generate aktif.
const WAIT: Record<string, string> = { queued: m("Dalam antrean…", "Queued…"), running: m("Sedang dibuat…", "Generating…"), saving: m("Menyimpan…", "Saving…") };
const PROMPT_EXAMPLES = [
  m("Fasad villa tropis dua lantai, atap landai, kayu dan batu alam…", "Two-storey tropical villa facade, sloped roof, wood and natural stone…"),
  m("Ruang tamu minimalis gaya Jepang, cahaya pagi, lantai kayu terang…", "Minimalist Japanese-style living room, morning light, light wood floor…"),
  m("Kafe industrial dengan bata ekspos, lampu gantung, dan banyak tanaman…", "Industrial café with exposed brick, pendant lights, and lots of plants…"),
  m("Kamar tidur hangat bernuansa alami, tekstur linen, jendela besar…", "Warm bedroom in earthy tones, linen textures, large windows…"),
];
const RATIOS = ["16:9", "4:3", "1:1", "3:4", "4:5", "9:16"];

function Img({ id, alt }: { id: number; alt: string }) {
  return <ImagePreview id={id} alt={alt} className="mbc-img" />;
}

async function DelFile({ id, name }: { id: number; name: string }) {
  const t = await getT();
  return (
    <form action={deleteFile} className="mbc-del">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="from" value="moodboard" />
      <Submit className="ib" aria-label={t(`Hapus gambar: ${name}`, `Delete image: ${name}`)} title={t("Hapus gambar", "Delete image")} confirmText={t(`Hapus "${name}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${name}"? This cannot be undone.`)}><Icon name="trash" /></Submit>
    </form>
  );
}

async function Entry({ e, projectId }: { e: FeedEntry; projectId: number }) {
  const t = await getT();
  if (e.t === "note") {
    return (
      <div className={e.ai ? "msg assistant" : "msg user"}>
        <div className="body mbc-note">
          <b>{e.title}</b>
          {e.body && <span>{e.body}</span>}
          {e.url && <a href={e.url} target="_blank" rel="noopener noreferrer nofollow">{e.url}</a>}
          <form action={removeNote} className="mbc-del">
            <input type="hidden" name="project_id" value={projectId} /><input type="hidden" name="id" value={e.id} />
            <Submit className="ib" aria-label={t(`Hapus catatan: ${e.title}`, `Delete note: ${e.title}`)} title={t("Hapus catatan", "Delete note")} confirmText={t(`Hapus "${e.title}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${e.title}"? This cannot be undone.`)}><Icon name="trash" /></Submit>
          </form>
        </div>
      </div>
    );
  }
  if (e.t === "image") {
    return (
      <div className="msg user">
        <div className="body mbc-media"><Img id={e.id} alt={e.name} /><DelFile id={e.id} name={e.name} /></div>
      </div>
    );
  }
  return (
    <>
      <div className="msg user">
        {e.sourceId !== null && <div className="body mbc-media mbc-att"><Img id={e.sourceId} alt={e.source ?? t("Gambar acuan", "Reference image")} /></div>}
        <div className="body">{e.request ?? t("Buat gambar konsep dari lingkup dan catatan.", "Generate a concept image from the scope and notes.")}{e.source && e.sourceId === null ? <span className="mbc-src">{t(" · acuan: ", " · reference: ")}{e.source}</span> : null}</div>
      </div>
      <div className="msg assistant">
        {e.status === "done" && e.fileId !== null
          ? <div className="body mbc-media"><Img id={e.fileId} alt={e.request ?? t("Gambar konsep AI", "AI concept image")} /><DelFile id={e.fileId} name={`Gambar AI ${e.id}`} /></div>
          : e.status === "failed"
            ? <div className="body mbc-err">{t("Gagal: ", "Failed: ")}{e.error ? t(e.error) : t("tanpa keterangan", "no details")}</div>
            : <div className="body mbc-media"><GenLoading ratio={e.ratio} label={t(WAIT[e.status] ?? WAIT.running)} /></div>}
      </div>
    </>
  );
}

export default async function MoodboardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const { id } = await params;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as { id: number; code: string; agency: string; title: string; client: string } | undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) notFound();
  const feed = boardFeed(conn, p.id);
  const lastJob = (conn.prepare("SELECT MAX(id) FROM media_jobs WHERE project_id=? AND board=1").pluck().get(p.id) as number | null) ?? 0;
  const images = boardImages(conn, p.id);
  const storageOn = objectStore() !== null;
  const genOn = storageOn && imageOn(mediaProvider());
  const usage = genOn ? mediaUsage(conn) : null;
  const active = feed.filter((e) => e.t === "gen" && (e.status === "queued" || e.status === "running" || e.status === "saving")).length;

  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title="Moodboard"
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>} />
      <Flash searchParams={searchParams} errorsOnly />

      <section className="panel mbc room" aria-label="Moodboard">
        <div className="room-top">
          <BrandTag user={user} projectId={p.id} pill />
          <AskAssistant projectId={p.id} text={t("Berikan ide konsep desain dari lingkup dan moodboard proyek ini.", "Suggest design concepts based on this project's scope and moodboard.")} icon>{t("Minta ide konsep", "Request concept ideas")}</AskAssistant>
        </div>
        <div className="chat-log mbc-log">
          {feed.length === 0 && (
            <div className="empty mbc-empty">
              <Icon name="photo" />
              <b>{t("Moodboard masih kosong", "The moodboard is empty")}</b>
              <span className="muted">{genOn && usage ? t("Unggah gambar atau tulis arahan untuk membuat gambar konsep.", "Upload an image or write a direction to generate a concept image.") : t("Tulis catatan, tempel tautan, atau unggah gambar.", "Write a note, paste a link, or upload an image.")}</span>
            </div>
          )}
          {feed.map((e) => <Entry key={`${e.t}${e.id}`} e={e} projectId={p.id} />)}
          {genOn && <MediaPoller projectId={p.id} active={active} poll={pollMedia} />}
          <ScrollEnd n={feed.length} />
        </div>

        <div className="mbc-box">
          <form action={sendBoard} className="mbc-form">
            <input type="hidden" name="project_id" value={p.id} />
            <TypingTextarea name="text" rows={2} maxLength={4000} aria-label={t("Tulis catatan atau arahan gambar", "Write a note or image direction")}
              placeholder={genOn && usage ? t("Tulis arahan gambar konsep…", "Write a concept image direction…") : t("Tulis catatan atau tempel tautan…", "Write a note or paste a link…")}
              examples={genOn && usage ? PROMPT_EXAMPLES : []} />
            <div className="mbc-bar ic">
              <FeatureSwitch agency={p.agency} slug="moodboard" projectId={p.id} icon />
              {genOn && usage && <IconSelect name="ratio" options={RATIOS} defaultValue="16:9" icon="ratio" label={t("Rasio gambar", "Image aspect ratio")} />}
              {/* Generate aktif: gambar jadi lampiran prompt (dikirim bersama). Tanpa generate: unggah langsung ke moodboard. */}
              {storageOn && genOn && usage && <BoardAttach projectId={p.id} maxBytes={MAX_FILE_BYTES} sent={lastJob} />}
              {storageOn && !(genOn && usage) && (
                <FileUpload projectId={p.id} maxBytes={MAX_FILE_BYTES} latestId={images[0]?.id ?? 0} board label={t("Unggah gambar", "Upload image")} accept="image/jpeg,image/png,image/webp,image/gif" hint="" icon />
              )}
              <span className="grow" />
              {/* Tanpa generate (kunci penyedia belum ada), catatan tetap bisa disimpan. */}
              {!(genOn && usage) && <Submit className="small ghost" name="do" value="note" pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan catatan", "Save note")}</Submit>}
              {genOn && usage && (
                <Submit className="small ai" name="do" value="gambar" pendingText={t("Mengirim…", "Sending…")} disabled={usage.over}
                  title={usage.over ? t("Batas anggaran media bulan ini telah tercapai", "This month's media budget limit has been reached") : undefined}><Icon name="sparkle" />{t("Buat gambar", "Generate")}</Submit>
              )}
            </div>
          </form>
          <div className="mbc-foot">
            {!storageOn && <span className="muted">{isSuperAdmin(user) ? t("Penyimpanan belum aktif (lihat README).", "Storage is not enabled (see README).") : t("Penyimpanan belum aktif. Hubungi admin.", "Storage is not enabled. Contact an admin.")}</span>}
          </div>
        </div>
      </section>
    </>
  );
}

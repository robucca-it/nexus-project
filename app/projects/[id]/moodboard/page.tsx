import { Fragment } from "react";
import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { MAX_FILE_BYTES } from "@/lib/config";
import { db } from "@/lib/db";
import { boardFeed, boardImages, type FeedEntry } from "@/lib/moodboard";
import { defaultModel, imageOn, mediaUsage, type SheetMaterial } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { objectStore } from "@/lib/storage";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { FileUpload } from "@/lib/ui/FileUpload";
import { Icon } from "@/lib/ui/Icon";
import { ParticleRing } from "@/lib/ui/ParticleRing";
import { MediaPoller } from "@/lib/ui/MediaForm";
import { Bubble, ChatDay } from "@/lib/ui/Bubble";
import { ChatRoom } from "@/lib/ui/ChatRoom";
import { BrandTag } from "@/lib/ui/BrandTag";
import { ScrollEnd } from "@/lib/ui/ScrollEnd";
import { Submit } from "@/lib/ui/Submit";
import { AskAssistant } from "@/lib/ui/AskAssistant";
import { ProjectRooms } from "@/lib/ui/FeatureSwitch";
import { deleteFile } from "../../../files/actions";
import { editMarked, pollMedia } from "../generate/actions";
import { removeNote, sendBoard } from "./actions";
import { ImagePreview } from "@/lib/ui/ImagePreview";
import { GenLoading } from "@/lib/ui/GenLoading";
import { IconSelect } from "@/lib/ui/IconSelect";
import { BoardAttach } from "@/lib/ui/BoardAttach";
import { TypingTextarea } from "@/lib/ui/TypingTextarea";
import { getT } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

// Rasio yang didukung Nano Banana 3 (lib/media.ts); Seedream tanpa 4:5 (jatuh ke 9:16). Diabaikan bila melampirkan gambar acuan.
// "Otomatis": mengikuti papan yang diubah, atau 3:4 untuk papan baru.
// Contoh arahan yang "diketik" bergantian di kotak tulis saat generate aktif.
const WAIT: Record<string, string> = { queued: m("Dalam antrean…", "Queued…"), running: m("Cooking", "Cooking"), saving: m("Menyimpan…", "Saving…") };
const PROMPT_EXAMPLES = [
  m("Dinding bata roster, lantai tegel kunci, kusen kayu jati…", "Breeze block walls, encaustic tile floor, teak frames…"),
  m("Villa tropis: batu alam, kayu ulin, anyaman rotan, linen krem…", "Tropical villa: natural stone, ironwood, woven rattan, cream linen…"),
  m("Kafe industrial: bata ekspos, beton, besi hitam, kulit cokelat…", "Industrial café: exposed brick, concrete, black steel, brown leather…"),
  m("Kamar tidur gaya Jepang: kayu terang, cat krem, kain katun…", "Japanese-style bedroom: light wood, cream paint, cotton fabric…"),
];
const RATIOS = [{ value: "auto", label: m("Otomatis", "Automatic") }, "16:9", "4:3", "1:1", "3:4", "4:5", "9:16"];

async function DelFile({ id, name }: { id: number; name: string }) {
  const t = await getT();
  return (
    <form action={deleteFile} className="msg-act">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="from" value="moodboard" />
      <Submit className="ib" aria-label={t(`Hapus gambar: ${name}`, `Delete image: ${name}`)} title={t("Hapus gambar", "Delete image")} confirmText={t(`Hapus "${name}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${name}"? This cannot be undone.`)}><Icon name="trash" /></Submit>
    </form>
  );
}

const FROM: Record<SheetMaterial["from"], string> = {
  permintaan: m("Dari permintaan", "From the request"), foto: m("Dari foto", "From photos"), proyek: m("Dari data proyek", "From project data"),
  brand: m("Dari brand", "From the brand"), usulan: m("Usulan AI", "AI suggestions"),
};

/** Asal tiap material di papan, supaya usulan AI tidak dikira keputusan tim, dan temuan pemeriksaannya. */
async function Sources({ materials, check }: { materials: SheetMaterial[]; check: string[] }) {
  const t = await getT();
  const rows = (Object.keys(FROM) as SheetMaterial["from"][]).flatMap((k) => {
    const names = materials.filter((x) => x.from === k).map((x) => x.label.charAt(0) + x.label.slice(1).toLowerCase());
    return names.length ? [`${t(FROM[k])}: ${names.join(", ")}`] : [];
  });
  return <><span className="msg-sub">{rows.join("\n")}</span>{check.length > 0 && <span className="msg-sub msg-err">{"\n"}{t("Perlu diperiksa: ", "Needs review: ")}{check.join(" ")}</span>}</>;
}

async function Entry({ e, projectId, me, canMark }: { e: FeedEntry; projectId: number; me: number; canMark: boolean }) {
  const t = await getT();
  const mark = canMark ? { projectId, board: true, action: editMarked } : undefined;
  const by = { name: e.author ?? t("Akun dihapus", "Deleted account"), photo: e.photo, mine: e.authorId === me, time: e.time, dateTime: `${e.day}T${e.time}` };
  if (e.t === "note") {
    return (
      <Bubble {...by} {...(e.ai ? { name: "AI", ai: true, mine: false } : {})}
        text={<><b>{e.title}</b>{e.body && `\n${e.body}`}{e.url && <>{"\n"}<a href={e.url} target="_blank" rel="noopener noreferrer nofollow">{e.url}</a></>}</>}
        action={
          <form action={removeNote} className="msg-act">
            <input type="hidden" name="project_id" value={projectId} /><input type="hidden" name="id" value={e.id} />
            <Submit className="ib" aria-label={t(`Hapus catatan: ${e.title}`, `Delete note: ${e.title}`)} title={t("Hapus catatan", "Delete note")} confirmText={t(`Hapus "${e.title}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${e.title}"? This cannot be undone.`)}><Icon name="trash" /></Submit>
          </form>
        } />
    );
  }
  if (e.t === "image") return <Bubble {...by} media={<ImagePreview id={e.id} alt={e.name} className="msg-img" mark={e.editable ? mark : undefined} />} action={<DelFile id={e.id} name={e.name} />} />;
  const ai = { name: "AI", ai: true, time: e.finishedTime };
  return (
    <>
      <Bubble {...by} media={e.sourceId !== null && <ImagePreview id={e.sourceId} alt={e.source ?? t("Gambar acuan", "Reference image")} className="msg-img src" mark={mark} />}
        text={<>{e.request ?? t("Buat moodboard dari lingkup dan catatan.", "Generate a moodboard from the scope and notes.")}{e.source && e.sourceId === null ? <span className="msg-sub">{t(" · acuan: ", " · reference: ")}{e.source}</span> : null}{e.marked ? <span className="msg-sub">{"\n"}{t("bagian yang ditandai", "marked area")}</span> : null}</>} />
      {e.status === "done" && e.fileId !== null
        ? <Bubble {...ai} media={<ImagePreview id={e.fileId} alt={e.request ?? t("Moodboard AI", "AI moodboard")} className="msg-img" mark={mark} />} text={e.materials.length > 0 && <Sources materials={e.materials} check={e.check} />} action={<DelFile id={e.fileId} name={`Gambar AI ${e.id}`} />} />
        : e.status === "failed"
          ? <Bubble {...ai} text={<span className="msg-err">{t("Gagal: ", "Failed: ")}{e.error ? t(e.error) : t("tanpa keterangan", "no details")}</span>} />
          : <Bubble {...ai} time={null} media={<GenLoading label={t(WAIT[e.status] ?? WAIT.running)} />} />}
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
  const canMark = usage !== null && !usage.over && defaultModel(mediaProvider(), "image", true) !== undefined;
  const active = feed.filter((e) => e.t === "gen" && (e.status === "queued" || e.status === "running" || e.status === "saving")).length;

  return (
    <ChatRoom title="Moodboard" feature="Moodboard" label={p.title} pick={t("Ganti proyek", "Switch project")} icon="projects" list={<ProjectRooms agency={p.agency} slug="moodboard" projectId={p.id} />}
      note={<BrandTag user={user} projectId={p.id} />} back={{ href: `/projects/${p.id}`, label: p.title }} alerts={<Flash searchParams={searchParams} errorsOnly />}
      actions={<AskAssistant projectId={p.id} text={t("Berikan ide konsep desain dari lingkup dan moodboard proyek ini.", "Suggest design concepts based on this project's scope and moodboard.")} icon>{t("Minta ide konsep", "Request concept ideas")}</AskAssistant>}>
      <div className="chat">
        <div className="chat-log">
          {feed.length === 0 && (
            <ParticleRing icon="photo" title={t("Moodboard masih kosong", "The moodboard is empty")}
              text={genOn && usage ? t("Tulis material atau unggah gambar untuk membuat papan material.", "Name materials or upload an image to generate a material board.") : t("Tulis catatan, tempel tautan, atau unggah gambar.", "Write a note, paste a link, or upload an image.")} />
          )}
          {feed.map((e, i) => (
            <Fragment key={`${e.t}${e.id}`}>
              {e.day !== feed[i - 1]?.day && <ChatDay>{t.day(e.day)}</ChatDay>}
              <Entry e={e} projectId={p.id} me={user.id} canMark={canMark} />
            </Fragment>
          ))}
          {genOn && <MediaPoller projectId={p.id} active={active} poll={pollMedia} />}
          <ScrollEnd n={feed.length} />
        </div>
        {!storageOn && <p className="muted chat-full">{isSuperAdmin(user) ? t("Penyimpanan belum aktif (lihat README).", "Storage is not enabled (see README).") : t("Penyimpanan belum aktif. Hubungi admin.", "Storage is not enabled. Contact an admin.")}</p>}
        <form action={sendBoard} className="chat-form bar">
          <input type="hidden" name="project_id" value={p.id} />
          {/* Generate aktif: gambar jadi lampiran prompt (dikirim bersama). Tanpa generate: unggah langsung ke moodboard. */}
          {storageOn && genOn && usage && <BoardAttach projectId={p.id} maxBytes={MAX_FILE_BYTES} sent={lastJob} icon="photo" />}
          {storageOn && !(genOn && usage) && (
            <FileUpload projectId={p.id} maxBytes={MAX_FILE_BYTES} latestId={images[0]?.id ?? 0} board label={t("Unggah gambar", "Upload image")} accept="image/jpeg,image/png,image/webp,image/gif" hint="" icon />
          )}
          {genOn && usage && <IconSelect name="ratio" options={RATIOS} defaultValue="auto" icon="ratio" label={t("Rasio gambar", "Image aspect ratio")} />}
          <div className="chat-say">
            <TypingTextarea name="text" rows={1} maxLength={4000} aria-label={t("Tulis catatan atau material", "Write a note or materials")}
              placeholder={genOn && usage ? t("Tulis material atau gaya…", "Write materials or a style…") : t("Tulis catatan atau tempel tautan…", "Write a note or paste a link…")}
              examples={genOn && usage ? PROMPT_EXAMPLES : []} />
            {/* Tanpa generate (kunci penyedia belum ada), catatan tetap bisa disimpan. */}
            {genOn && usage
              ? <Submit name="do" value="gambar" disabled={usage.over} title={usage.over ? t("Batas anggaran media bulan ini telah tercapai", "This month's media budget limit has been reached") : undefined}><Icon name="arrowRight" /><span className="sl">{t("Buat gambar", "Generate")}</span></Submit>
              : <Submit name="do" value="note"><Icon name="arrowRight" /><span className="sl">{t("Simpan catatan", "Save note")}</span></Submit>}
          </div>
        </form>
      </div>
    </ChatRoom>
  );
}

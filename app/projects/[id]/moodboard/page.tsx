import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { MAX_FILE_BYTES } from "@/lib/config";
import { db } from "@/lib/db";
import { boardFeed, boardImages, type FeedEntry } from "@/lib/moodboard";
import { mediaUsage } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { objectStore } from "@/lib/storage";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { FileUpload } from "@/lib/ui/FileUpload";
import { Icon } from "@/lib/ui/Icon";
import { MediaPoller } from "@/lib/ui/MediaForm";
import { PageHeader } from "@/lib/ui/Page";
import { ScrollEnd } from "@/lib/ui/ScrollEnd";
import { Submit } from "@/lib/ui/Submit";
import { AskAssistant } from "@/lib/ui/AskAssistant";
import { FeatureSwitch } from "@/lib/ui/FeatureSwitch";
import { deleteFile } from "../../../files/actions";
import { pollMedia } from "../generate/actions";
import { removeNote, sendBoard } from "./actions";

const usd = (n: number) => `US$ ${n.toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// Rasio yang didukung Nano Banana 3 (lib/media.ts); diabaikan bila memakai gambar acuan.
const RATIOS = ["16:9", "4:3", "1:1", "3:4", "4:5", "9:16"];
// created_at disimpan UTC; tampil dalam WIB.
const wib = (at: string) => {
  const d = new Date(`${at.replace(" ", "T")}Z`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

function Img({ id, alt }: { id: number; alt: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- berkas di object storage lewat URL bertanda tangan; next/image tidak bisa mengambilnya
  return <a href={`/files/${id}`} className="mbc-img"><img src={`/files/${id}`} alt={alt} loading="lazy" /></a>;
}

function DelFile({ id, name }: { id: number; name: string }) {
  return (
    <form action={deleteFile} className="mbc-del">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="from" value="moodboard" />
      <Submit className="ib" aria-label={`Hapus gambar: ${name}`} title="Hapus gambar" confirmText={`Hapus "${name}"? Nggak bisa dibalikin.`}><Icon name="trash" /></Submit>
    </form>
  );
}

function Entry({ e, projectId }: { e: FeedEntry; projectId: number }) {
  const meta = (who: string | null) => <span className="who">{who ?? "Akun terhapus"} · {wib(e.at)}</span>;
  if (e.t === "note") {
    return (
      <div className={e.ai ? "msg assistant" : "msg user"}>
        {meta(e.ai ? `AI · diminta ${e.author ?? "akun terhapus"}` : e.author)}
        <div className="body mbc-note">
          <b>{e.title}</b>
          {e.body && <span>{e.body}</span>}
          {e.url && <a href={e.url} target="_blank" rel="noopener noreferrer nofollow">{e.url}</a>}
          <form action={removeNote} className="mbc-del">
            <input type="hidden" name="project_id" value={projectId} /><input type="hidden" name="id" value={e.id} />
            <Submit className="ib" aria-label={`Hapus catatan: ${e.title}`} title="Hapus catatan" confirmText={`Hapus "${e.title}"? Nggak bisa dibalikin.`}><Icon name="trash" /></Submit>
          </form>
        </div>
      </div>
    );
  }
  if (e.t === "image") {
    return (
      <div className="msg user">
        {meta(e.author)}
        <div className="body mbc-media"><Img id={e.id} alt={e.name} /><DelFile id={e.id} name={e.name} /></div>
      </div>
    );
  }
  return (
    <>
      <div className="msg user">
        {meta(e.author)}
        <div className="body">{e.request ?? "Buat gambar konsep dari scope dan catatan."}{e.source ? <span className="mbc-src"> · acuan: {e.source}</span> : null}</div>
      </div>
      <div className="msg assistant">
        <span className="who">AI</span>
        {e.status === "done" && e.fileId !== null
          ? <div className="body mbc-media"><Img id={e.fileId} alt={e.request ?? "Gambar konsep AI"} /><DelFile id={e.fileId} name={`Gambar AI ${e.id}`} /></div>
          : e.status === "failed"
            ? <div className="body mbc-err">Gagal: {e.error ?? "tanpa keterangan"}</div>
            : <div className="body mbc-wait"><span className="spin" aria-hidden="true" />Lagi dibuat…</div>}
      </div>
    </>
  );
}

export default async function MoodboardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id } = await params;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as { id: number; code: string; agency: string; title: string; client: string } | undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) notFound();
  const feed = boardFeed(conn, p.id);
  const images = boardImages(conn, p.id);
  const storageOn = objectStore() !== null;
  const genOn = storageOn && mediaProvider() !== null;
  const usage = genOn ? mediaUsage(conn) : null;
  const active = feed.filter((e) => e.t === "gen" && (e.status === "queued" || e.status === "running" || e.status === "saving")).length;

  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title="Moodboard"
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>}>
        <FeatureSwitch agency={p.agency} slug="moodboard" projectId={p.id} />
        <AskAssistant projectId={p.id} text="Kasih ide konsep desain dari scope dan moodboard proyek ini.">Minta ide konsep</AskAssistant>
      </PageHeader>
      <Flash searchParams={searchParams} />

      <section className="panel mbc" aria-label="Moodboard">
        <div className="chat-log mbc-log">
          {feed.length === 0 && (
            <div className="empty mbc-empty">
              <Icon name="photo" />
              <b>Moodboard masih kosong</b>
              <span className="muted">Tulis catatan, tempel link, unggah gambar, atau minta gambar konsep.</span>
            </div>
          )}
          {feed.map((e) => <Entry key={`${e.t}${e.id}`} e={e} projectId={p.id} />)}
          {genOn && <MediaPoller projectId={p.id} active={active} poll={pollMedia} />}
          <ScrollEnd n={feed.length} />
        </div>

        <div className="mbc-box">
          <form action={sendBoard} className="mbc-form">
            <input type="hidden" name="project_id" value={p.id} />
            <textarea name="text" rows={2} maxLength={4000} aria-label="Tulis catatan atau arahan gambar"
              placeholder={genOn ? "Tulis catatan, tempel link, atau arahan gambar konsep…" : "Tulis catatan atau tempel link…"} />
            <div className="mbc-bar">
              {genOn && usage && (
                <>
                  <select name="ratio" defaultValue="16:9" aria-label="Rasio gambar">{RATIOS.map((r) => <option key={r}>{r}</option>)}</select>
                  {images.length > 0 && (
                    <select name="source_file_id" defaultValue="" aria-label="Gambar acuan">
                      <option value="">Tanpa acuan</option>{images.map((f) => <option key={f.id} value={f.id}>Acuan: {f.name}</option>)}
                    </select>
                  )}
                </>
              )}
              <span className="grow" />
              <Submit className="small ghost" name="do" value="note" pendingText="Menyimpan…">Simpan catatan</Submit>
              {genOn && usage && (
                <Submit className="small ai" name="do" value="gambar" pendingText="Mengirim…" disabled={usage.over}
                  title={usage.over ? "Pagu generate bulan ini udah habis" : undefined}><Icon name="sparkle" />Buat gambar</Submit>
              )}
            </div>
          </form>
          <div className="mbc-foot">
            {storageOn
              ? <FileUpload projectId={p.id} maxBytes={MAX_FILE_BYTES} latestId={images[0]?.id ?? 0} board label="Unggah gambar" accept="image/jpeg,image/png,image/webp,image/gif" hint="JPG, PNG, WebP, GIF" />
              : <span className="muted">{isSuperAdmin(user) ? "Storage belum aktif (lihat README)." : "Storage lagi off. Kabari admin."}</span>}
            {genOn && usage && <span className="muted num mbc-cost">Gambar AI ±US$ 0,05 · bulan ini {usd(usage.spentUsd)} / {usd(usage.budgetUsd)}</span>}
          </div>
        </div>
      </section>
    </>
  );
}

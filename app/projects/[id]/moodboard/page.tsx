import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { MAX_FILE_BYTES } from "@/lib/config";
import { db } from "@/lib/db";
import { boardImages, boardJobs, boardNotes, MAX_BRIEF_NOTES } from "@/lib/moodboard";
import { mediaUsage } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { MediaPoller } from "@/lib/ui/MediaForm";
import { pollMedia } from "../generate/actions";
import { objectStore } from "@/lib/storage";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { FileUpload } from "@/lib/ui/FileUpload";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { deleteFile } from "../../../files/actions";
import { AskAssistant } from "@/lib/ui/AskAssistant";
import { addNote, generateConcept, removeNote } from "./actions";
import { FeatureSwitch } from "@/lib/ui/FeatureSwitch";

const usd = (n: number) => `US$ ${n.toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// Rasio yang didukung Nano Banana 3 (lib/media.ts); diabaikan bila memakai gambar acuan.
const RATIOS = ["16:9", "4:3", "1:1", "3:4", "4:5", "9:16"];

export default async function MoodboardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id } = await params;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as { id: number; code: string; agency: string; title: string; client: string } | undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) notFound();
  const images = boardImages(conn, p.id);
  const notes = boardNotes(conn, p.id);
  const storageOn = objectStore() !== null;
  const genOn = storageOn && mediaProvider() !== null;
  const usage = genOn ? mediaUsage(conn) : null;
  const jobs = genOn ? boardJobs(conn, p.id) : [];
  const active = jobs.filter((j) => j.status !== "failed").length;

  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title="Moodboard"
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>}>
        <FeatureSwitch agency={p.agency} slug="moodboard" projectId={p.id} />
        <AskAssistant projectId={p.id} text="Kasih ide konsep desain dari scope dan moodboard proyek ini.">Minta ide konsep</AskAssistant>
      </PageHeader>
      <Flash searchParams={searchParams} />

      <div className="panel">
        <div className="ph2"><h2>Gambar referensi</h2>{images.length > 0 && <span className="muted num">{images.length} gambar</span>}</div>
        {storageOn
          ? <FileUpload projectId={p.id} maxBytes={MAX_FILE_BYTES} latestId={images[0]?.id ?? 0} board label="Tambah gambar" accept="image/jpeg,image/png,image/webp,image/gif"
            hint="JPG, PNG, WebP, atau GIF." />
          : <p className="muted">{isSuperAdmin(user)
            ? "Storage belum aktif (lihat README)."
            : "Storage lagi off. Kabari admin."}</p>}
        {images.length === 0 ? (storageOn && <Empty title="Belum ada gambar" />) : (
          <ul className="mb-grid">
            {images.map((f) => (
              <li key={f.id}>
                {/* eslint-disable-next-line @next/next/no-img-element -- berkas di object storage lewat URL bertanda tangan; next/image tidak bisa mengambilnya */}
                <a href={`/files/${f.id}`} title={f.name}><img src={`/files/${f.id}`} alt={f.name} loading="lazy" /></a>
                {f.ai ? <span className="tag ai mb-ai" title="Gambar konsep dari AI">AI</span> : null}
                <form action={deleteFile}>
                  <input type="hidden" name="id" value={f.id} /><input type="hidden" name="from" value="moodboard" />
                  <Submit className="ib danger" aria-label={`Hapus gambar: ${f.name}`} title="Hapus gambar" confirmText={`Hapus "${f.name}"? Nggak bisa dibalikin.`}><Icon name="trash" /></Submit>
                </form>
              </li>
            ))}
          </ul>
        )}
      </div>

      {genOn && usage && (
        <div className="panel">
          <div className="ph2"><h2>Gambar konsep AI</h2><span className={usage.over ? "num overdue" : "muted num"}>Bulan ini {usd(usage.spentUsd)} / {usd(usage.budgetUsd)}</span></div>
          <MediaPoller projectId={p.id} active={active} poll={pollMedia} />
          {jobs.filter((j) => j.status === "failed").map((j) => <div key={j.id} className="alert err">Gagal: {j.error ?? "tanpa keterangan"}</div>)}
          <form action={generateConcept} className="gen-form mb-gen">
            <input type="hidden" name="project_id" value={p.id} />
            {notes.length > 0 && (
              <fieldset className="mb-pick">
                <legend>Dari catatan (maks {MAX_BRIEF_NOTES})</legend>
                {notes.slice(0, 30).map((n) => (
                  <label key={n.id} className="check"><input type="checkbox" name="note" value={n.id} /> {n.title}</label>
                ))}
              </fieldset>
            )}
            <label htmlFor="mb-i">Arahan tambahan (opsional)</label>
            <textarea id="mb-i" name="instruction" maxLength={1000} rows={2} placeholder="Contoh: fasad malam hari, lampu hangat, banyak tanaman" />
            <div className="grid2">
              <div><label htmlFor="mb-r">Rasio</label>
                <select id="mb-r" name="ratio" defaultValue="16:9">{RATIOS.map((r) => <option key={r}>{r}</option>)}</select></div>
              <div><label htmlFor="mb-s">Gambar acuan (opsional)</label>
                <select id="mb-s" name="source_file_id" defaultValue=""><option value="">Tanpa acuan</option>{images.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></div>
            </div>
            <div className="row">
              <p className="muted gen-note">Prompt disusun AI dari scope{notes.length ? " dan catatan terpilih" : ""}, lalu dikirim ke fal.ai. Hasilnya masuk Gambar referensi.</p>
              <Submit className="small" pendingText="Mengirim…" disabled={usage.over}><Icon name="sparkle" />Buat gambar</Submit>
            </div>
          </form>
        </div>
      )}

      <div className="panel">
        <div className="ph2"><h2>Catatan & link</h2>{notes.length > 0 && <span className="muted num">{notes.length} catatan</span>}</div>
        <form action={addNote} className="mb-add">
          <input type="hidden" name="project_id" value={p.id} />
          <div className="grid2">
            <div><label htmlFor="mb-t">Judul</label><input id="mb-t" name="title" required maxLength={160} placeholder="Contoh: fasad kaca lengkung" /></div>
            <div><label htmlFor="mb-u">Link (opsional)</label><input id="mb-u" name="url" type="url" maxLength={2000} placeholder="https://" /></div>
          </div>
          <label htmlFor="mb-b">Catatan (opsional)</label>
          <textarea id="mb-b" name="body" maxLength={2000} rows={3} />
          <div className="actions"><Submit className="small" pendingText="Menambah…"><Icon name="plus" />Tambah catatan</Submit></div>
        </form>
        {notes.length === 0 ? <Empty title="Belum ada catatan" /> : (
          <ul className="mb-notes">
            {notes.map((n) => (
              <li key={n.id}>
                <div className="mb-nh">
                  <b>{n.title}</b>{n.ai_generated ? <span className="tag ai" title="Usulan AI">AI</span> : null}
                  <form action={removeNote}>
                    <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={n.id} />
                    <Submit className="ib danger" aria-label={`Hapus catatan: ${n.title}`} title="Hapus catatan" confirmText={`Hapus "${n.title}"? Nggak bisa dibalikin.`}><Icon name="trash" /></Submit>
                  </form>
                </div>
                {n.body && <p>{n.body}</p>}
                {n.url && <a href={n.url} target="_blank" rel="noopener noreferrer nofollow">{n.url}</a>}
                {n.author && <span className="muted">{n.ai_generated ? `Diminta ${n.author}` : n.author}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { MAX_FILE_BYTES } from "@/lib/config";
import { db } from "@/lib/db";
import { boardImages, boardNotes } from "@/lib/moodboard";
import { objectStore } from "@/lib/storage";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { FileUpload } from "@/lib/ui/FileUpload";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { deleteFile } from "../../../files/actions";
import { addNote, aiConcepts, removeNote } from "./actions";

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

  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title="Moodboard"
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>}>
        <form action={aiConcepts}>
          <input type="hidden" name="project_id" value={p.id} />
          <Submit className="ai small" pendingText="AI menyusun arah konsep"><Icon name="sparkle" />Usulkan arah konsep</Submit>
        </form>
      </PageHeader>
      <Flash searchParams={searchParams} />

      <div className="panel">
        <div className="ph2"><h2>Gambar referensi</h2>{images.length > 0 && <span className="muted num">{images.length} gambar</span>}</div>
        {storageOn
          ? <FileUpload projectId={p.id} maxBytes={MAX_FILE_BYTES} latestId={images[0]?.id ?? 0} board label="Tambah gambar" accept="image/jpeg,image/png,image/webp,image/gif"
            hint="JPG, PNG, WebP, atau GIF. Gambar juga tercatat di panel Berkas proyek." />
          : <p className="muted">{isSuperAdmin(user)
            ? "Penyimpanan berkas belum aktif, jadi gambar belum bisa diunggah (lihat README, bagian Berkas proyek). Catatan dan tautan di bawah tetap bisa dipakai."
            : "Penyimpanan berkas sedang tidak aktif, jadi gambar belum bisa diunggah. Catatan dan tautan di bawah tetap bisa dipakai."}</p>}
        {images.length === 0 ? (storageOn && <Empty title="Belum ada gambar">Unggah foto referensi, sketsa, atau tangkapan layar untuk proyek ini.</Empty>) : (
          <ul className="mb-grid">
            {images.map((f) => (
              <li key={f.id}>
                {/* eslint-disable-next-line @next/next/no-img-element -- berkas di object storage lewat URL bertanda tangan; next/image tidak bisa mengambilnya */}
                <a href={`/files/${f.id}`} title={f.name}><img src={`/files/${f.id}`} alt={f.name} loading="lazy" /></a>
                <form action={deleteFile}>
                  <input type="hidden" name="id" value={f.id} /><input type="hidden" name="from" value="moodboard" />
                  <Submit className="ib danger" aria-label={`Hapus gambar: ${f.name}`} title="Hapus gambar" confirmText={`Hapus gambar "${f.name}"? Berkasnya ikut terhapus dan tidak bisa dikembalikan.`}><Icon name="trash" /></Submit>
                </form>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="panel">
        <div className="ph2"><h2>Catatan dan tautan</h2>{notes.length > 0 && <span className="muted num">{notes.length} catatan</span>}</div>
        <form action={addNote} className="mb-add">
          <input type="hidden" name="project_id" value={p.id} />
          <div className="grid2">
            <div><label htmlFor="mb-t">Judul</label><input id="mb-t" name="title" required maxLength={160} placeholder="mis. Fasad kaca lengkung" /></div>
            <div><label htmlFor="mb-u">Tautan (opsional)</label><input id="mb-u" name="url" type="url" maxLength={2000} placeholder="https://" /></div>
          </div>
          <label htmlFor="mb-b">Catatan (opsional)</label>
          <textarea id="mb-b" name="body" maxLength={2000} rows={3} />
          <div className="actions"><Submit className="small" pendingText="Menambah"><Icon name="plus" />Tambah catatan</Submit></div>
        </form>
        {notes.length === 0 ? <Empty title="Belum ada catatan">Simpan tautan referensi dan catatan arah desain, atau minta AI mengusulkan beberapa arah konsep dari scope proyek.</Empty> : (
          <ul className="mb-notes">
            {notes.map((n) => (
              <li key={n.id}>
                <div className="mb-nh">
                  <b>{n.title}</b>{n.ai_generated ? <span className="tag ai" title="Usulan AI. Bahan diskusi, bukan keputusan desain.">AI</span> : null}
                  <form action={removeNote}>
                    <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={n.id} />
                    <Submit className="ib danger" aria-label={`Hapus catatan: ${n.title}`} title="Hapus catatan" confirmText={`Hapus catatan "${n.title}"? Tindakan ini tidak bisa dibatalkan.`}><Icon name="trash" /></Submit>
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

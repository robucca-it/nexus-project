import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { deckImages, getDeck, MAX_SLIDE_BODY, MAX_SLIDE_LINES, MAX_SLIDE_TITLE, MAX_SLIDES } from "@/lib/decks";
import { objectStore } from "@/lib/storage";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { PageHeader } from "@/lib/ui/Page";
import { SlideView } from "@/lib/ui/SlideView";
import { Submit } from "@/lib/ui/Submit";
import { newSlide, removeDeck, removeSlide, renameDeckAction, saveSlideAction, slideDown, slideUp } from "../actions";

export default async function DeckEditPage({ params, searchParams }: { params: Promise<{ id: string; deck: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id, deck: deckParam } = await params;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.agency, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as { id: number; agency: string; title: string; client: string } | undefined;
  if (!p || !canAccess(user, p.agency)) notFound();
  const deck = /^\d{1,12}$/.test(deckParam) ? getDeck(conn, p.id, Number(deckParam)) : null;
  if (!deck) notFound();
  // Tanpa penyimpanan berkas, gambar tidak bisa ditampilkan: slide dirender tanpa gambar dan pilihannya disembunyikan.
  const storageOn = objectStore() !== null;
  const images = storageOn ? deckImages(conn, p.id) : [];
  const sp = await searchParams;
  const at = typeof sp.at === "string" ? sp.at : null;
  const here = at !== null && deck.slides.some((s) => `s${s.id}` === at);
  const footer = `${p.client} · ${p.title}`;
  const ids = <><input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="deck_id" value={deck.id} /></>;

  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}/presentasi`, label: "Presentasi" }} title={deck.title}
        sub={<>{deck.ai_generated === 1 && <span className="tag ai">draf AI</span>}<span className="num">{deck.slides.length} slide</span><span>{p.title}</span></>}>
        <Link className="btn small" href={`/projects/${p.id}/presentasi/${deck.id}/tayang`}>Tayangkan</Link>
      </PageHeader>
      {!here && <Flash searchParams={searchParams} />}
      {deck.ai_generated === 1 && <div className="alert note">Kerangka ini disusun AI dari catatan proyek. Periksa setiap slide: AI bisa keliru, dan butir bertanda [isi oleh tim: ...] memang belum punya bahan.</div>}

      <ol className="deck-edit">
        {deck.slides.map((s, i) => (
          <li className="panel" id={`s${s.id}`} key={s.id}>
            {here && at === `s${s.id}` && <Flash searchParams={searchParams} />}
            <div className="deck-row">
              <div className="deck-prev"><SlideView slide={{ id: s.id, title: s.title, body: s.body, src: storageOn && s.file_id ? `/files/${s.file_id}` : null }} index={i + 1} total={deck.slides.length} footer={footer} /></div>
              <form action={saveSlideAction} className="deck-form">
                {ids}<input type="hidden" name="id" value={s.id} />
                <label>Judul slide {i + 1}{i === 0 ? " (sampul)" : ""}
                  <input name="title" defaultValue={s.title} maxLength={MAX_SLIDE_TITLE} />
                </label>
                <label>Isi
                  <textarea name="body" defaultValue={s.body} maxLength={MAX_SLIDE_BODY} rows={5} placeholder={"Satu paragraf pendek, atau butir:\n- butir pertama\n- butir kedua"} />
                </label>
                {storageOn && (
                  <label>Gambar
                    <select name="file_id" defaultValue={s.file_id ?? ""}>
                      <option value="">Tanpa gambar</option>
                      {images.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                      {/* Gambar terpasang yang tidak masuk daftar (daftar dibatasi) tetap harus bisa dipertahankan. */}
                      {s.file_id !== null && !images.some((f) => f.id === s.file_id) && <option value={s.file_id}>Gambar terpasang</option>}
                    </select>
                  </label>
                )}
                <div className="row">
                  <Submit className="small" pendingText="Menyimpan">Simpan slide</Submit>
                </div>
              </form>
            </div>
            <div className="row deck-tools">
              <form action={slideUp}>{ids}<input type="hidden" name="id" value={s.id} /><Submit className="small ghost" disabled={i === 0} pendingText="Memindah">Naikkan</Submit></form>
              <form action={slideDown}>{ids}<input type="hidden" name="id" value={s.id} /><Submit className="small ghost" disabled={i === deck.slides.length - 1} pendingText="Memindah">Turunkan</Submit></form>
              <form action={removeSlide}>{ids}<input type="hidden" name="id" value={s.id} /><Submit className="small danger" disabled={deck.slides.length === 1} pendingText="Menghapus" confirmText={`Hapus slide ${i + 1}${s.title ? ` "${s.title}"` : ""}? Isinya tidak bisa dikembalikan.`}>Hapus slide</Submit></form>
            </div>
          </li>
        ))}
      </ol>

      <div className="panel">
        <form action={newSlide} className="row">
          {ids}
          <Submit pendingText="Menambah" disabled={deck.slides.length >= MAX_SLIDES}><Icon name="plus" />Tambah slide</Submit>
          <span className="muted">Isi slide maksimal {MAX_SLIDE_BODY} karakter dan {MAX_SLIDE_LINES} baris supaya muat di layar. Pratinjau tiap slide menunjukkan tampilan sebenarnya; teks yang tidak muat akan terpotong.{storageOn ? " Gambar diambil dari berkas proyek (unggah di panel Berkas)." : " Gambar belum bisa dipasang karena penyimpanan berkas belum aktif."}</span>
        </form>
      </div>

      <details className="disc">
        <summary><Icon name="plus" />Judul dan hapus presentasi</summary>
        <div className="disc-b">
          <form action={renameDeckAction} className="row">
            {ids}
            <input name="title" defaultValue={deck.title} required maxLength={MAX_SLIDE_TITLE} aria-label="Judul presentasi" />
            <Submit className="small" pendingText="Menyimpan">Simpan judul</Submit>
          </form>
          <form action={removeDeck} className="row" style={{ marginTop: 12 }}>
            {ids}
            <Submit className="small danger" pendingText="Menghapus" confirmText={`Hapus presentasi "${deck.title}" beserta ${deck.slides.length} slidenya? Tidak bisa dikembalikan.`}>Hapus presentasi</Submit>
          </form>
        </div>
      </details>
    </>
  );
}

import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { objectStore } from "@/lib/storage";
import { MAX_PANO_BYTES, tourScenes, tourShare } from "@/lib/tour";
import { fmtBytes, fmtDate } from "@/lib/util";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { FileUpload } from "@/lib/ui/FileUpload";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { PanoViewer } from "@/lib/ui/PanoViewer";
import { Submit } from "@/lib/ui/Submit";
import { deleteFile } from "../../../files/actions";
import { renameTourScene, shareTour, unshareTour } from "./actions";

export default async function TourPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id } = await params;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as { id: number; code: string; agency: string; title: string; client: string } | undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) notFound();
  const scenes = tourScenes(conn, p.id);
  const share = tourShare(conn, p.id);
  const storageOn = objectStore() !== null;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");

  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title="Tur 360"
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>} />
      <Flash searchParams={searchParams} />

      {scenes.length > 0 && storageOn && (
        <div className="panel">
          <PanoViewer scenes={scenes.map((s) => ({ id: s.id, title: s.title, src: `/files/${s.id}` }))} />
          <div className="actions pano-share">
            {share ? (
              <form action={unshareTour}>
                <input type="hidden" name="project_id" value={p.id} />
                <Submit className="small danger" pendingText="Mencabut" confirmText="Cabut link klien? Klien tidak bisa lagi membuka tur ini lewat link itu.">Cabut link klien</Submit>
              </form>
            ) : (
              <form action={shareTour}>
                <input type="hidden" name="project_id" value={p.id} />
                <Submit className="small ghost" pendingText="Membuat link">Buat link klien</Submit>
              </form>
            )}
          </div>
          {share && (
            <p className="dw-link">
              <label htmlFor="tur-link">Link klien (berlaku sampai {fmtDate(share.expires_at, true)}). Siapa pun yang memegang link ini bisa melihat semua panorama tur, tanpa login. Berkas proyek lain tidak ikut terbuka.</label>
              <input id="tur-link" readOnly value={`${proto}://${host}/review/tur/${share.token}`} />
            </p>
          )}
        </div>
      )}

      <div className="panel">
        <div className="ph2"><h2>Panorama</h2>{scenes.length > 0 && <span className="muted num">{scenes.length} ruang</span>}</div>
        {storageOn
          ? <FileUpload projectId={p.id} maxBytes={MAX_PANO_BYTES} latestId={scenes.at(-1)?.id ?? 0} pano label="Tambah panorama" accept="image/jpeg,image/png,image/webp"
            hint={`Foto 360 equirectangular (rasio 2:1) dari mesin render, JPG, PNG, atau WebP, maks ${fmtBytes(MAX_PANO_BYTES)}. Satu berkas per ruang.`} />
          : <p className="muted">{isSuperAdmin(user)
            ? "Penyimpanan berkas belum aktif, jadi panorama belum bisa diunggah atau ditampilkan (lihat README, bagian Berkas proyek)."
            : "Penyimpanan berkas sedang tidak aktif, jadi panorama belum bisa diunggah atau ditampilkan. Hubungi admin."}</p>}
        {scenes.length === 0 ? (storageOn && <Empty title="Belum ada panorama">Unggah satu panorama 360 per ruang. Urutan unggah menjadi urutan ruang di tur, dan nama ruang bisa diganti setelah diunggah.</Empty>) : (
          <ul className="att-list pano-list">
            {scenes.map((s, i) => (
              <li key={s.id}>
                <span className="att-thumb" aria-hidden="true">{i + 1}</span>
                <form action={renameTourScene} className="att-n pano-name">
                  <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={s.id} />
                  <span className="row">
                    <input name="title" defaultValue={s.title} required maxLength={80} aria-label={`Nama ruang ${i + 1}`} />
                    <Submit className="small ghost" pendingText="Menyimpan">Simpan</Submit>
                  </span>
                  <span className="muted num">{s.name} · {fmtBytes(s.size_bytes)}{s.uploader ? ` · ${s.uploader}` : ""}</span>
                </form>
                <form action={deleteFile}>
                  <input type="hidden" name="id" value={s.id} /><input type="hidden" name="from" value="tur" />
                  <Submit className="ib danger" aria-label={`Hapus panorama ${s.title}`} title="Hapus panorama" confirmText={`Hapus panorama "${s.title}"? Berkasnya ikut terhapus dan tidak bisa dikembalikan.`}><Icon name="trash" /></Submit>
                </form>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

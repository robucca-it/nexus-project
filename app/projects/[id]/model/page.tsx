import { headers } from "next/headers";
import { after } from "next/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { MAX_FILE_BYTES } from "@/lib/config";
import { db } from "@/lib/db";
import { ensureModelInfo, listModels, MODEL_AUTOLOAD_BYTES, sizeLabel, type ModelInfo } from "@/lib/model3d";
import { readModelEdits } from "@/lib/modelEdits";
import { makingFor, MAX_OBJECT_BYTES, MAX_PHOTO_BYTES, objectBytes, objectSources, readModelObjects } from "@/lib/modelObjects";
import { modelShare } from "@/lib/modelShare";
import { objectStore, StoreError } from "@/lib/storage";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { CopyLink } from "@/lib/ui/ContentForm";
import { FileUpload } from "@/lib/ui/FileUpload";
import { Icon } from "@/lib/ui/Icon";
import { ModelViewer } from "@/lib/ui/ModelViewer";
import { ParticleRing } from "@/lib/ui/ParticleRing";
import { ChatRoom } from "@/lib/ui/ChatRoom";
import { Submit } from "@/lib/ui/Submit";
import { deleteFile } from "../../../files/actions";
import { ProjectRooms } from "@/lib/ui/FeatureSwitch";
import { canRetrySave, listJobs, mediaModel, mediaUsage, modelOn, sourceImages, syncJobs } from "@/lib/media";
import { getKurs, rp } from "@/lib/money";
import { mediaProvider } from "@/lib/mediaProvider";
import { GenLoading } from "@/lib/ui/GenLoading";
import { Model3dForm } from "@/lib/ui/Model3dForm";
import { TRIPO_MAX_PROMPT, TRIPO_VARIANTS } from "@/lib/tripo";
import { MediaPoller } from "@/lib/ui/MediaForm";
import { pollMedia } from "../generate/actions";
import { addObject, generate3d, photoObject, photoState, removeObject, resizeObject, retryModel, saveModelEdits, saveObjectEdits, shareModel, unshareModel } from "./actions";
import { getT } from "@/lib/i18nServer";

export default async function ModelPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as { id: number; code: string; agency: string; title: string; client: string } | undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) notFound();
  const models = listModels(conn, p.id);
  const store = objectStore();
  const picked = typeof sp.f === "string" ? Number(sp.f) : 0;
  // Tanpa pilihan: model terbaru yang bukan benda tambahan di model lain.
  const parts = objectSources(conn, p.id);
  const current = models.find((m) => m.id === picked) ?? models.find((m) => !parts.has(m.id)) ?? models[0];

  // Generate 3D (Tripo): butuh storage dan kunci Tripo. Job aktif tampil sebagai bola tunggu di panggung,
  // kecuali pengguna sedang memilih model tertentu lewat tab.
  const provider = mediaProvider();
  const genOn = store !== null && modelOn(provider);
  const jobs = provider ? listJobs(conn, p.id, 5, ["model"]) : [];
  const running = jobs.filter((j) => j.status === "queued" || j.status === "running" || j.status === "saving");
  // Benda dari foto diletakkan penampil sendiri, jadi panggungnya tidak diganti layar tunggu. Yang tidak ditunggu siapa pun
  // (pemintanya menutup halaman) tetap dimajukan setiap kali halaman ini dibuka.
  const active = running.filter((j) => !j.params.place).length;
  if (store && provider && running.length > active) after(() => syncJobs(conn, store, provider, p.id).catch((e) => console.error("[media] sinkron gagal:", e)));
  const lastFailed = jobs[0]?.status === "failed" ? jobs[0] : null;
  const retry = lastFailed !== null && genOn && canRetrySave(conn, lastFailed.id);
  const images = genOn ? sourceImages(conn, p.id) : [];
  const over = genOn && mediaUsage(conn).over;
  const waiting = active > 0 && !picked;
  const extra = current ? objectBytes(conn, current.id) : 0;

  // Ringkasan dibuat saat unggah; di sini hanya untuk model yang belum punya (mis. diunggah lewat panel Berkas).
  let info: ModelInfo | null = null;
  if (current && store) {
    try {
      info = await ensureModelInfo(conn, store, current);
    } catch (e) {
      if (!(e instanceof StoreError)) throw e;
      console.error("[model]", e);
    }
  }

  const share = current ? modelShare(conn, current.id) : null;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const shareUrl = share ? `${proto}://${host}/review/model/${share.token}` : "";

  const title = t("Model 3D", "3D model");
  return (
    <ChatRoom className="vc" title={title} feature={title} label={p.title} pick={t("Ganti proyek", "Switch project")} icon="projects" list={<ProjectRooms agency={p.agency} slug="model" projectId={p.id} />}
      back={{ href: `/projects/${p.id}`, label: p.title }} alerts={<Flash searchParams={searchParams} errorsOnly />}
      actions={current && (
        <>
          {store && (share ? (
            <form action={unshareModel}>
              <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="file_id" value={current.id} />
              <Submit className="act danger" aria-label={t("Cabut tautan klien", "Revoke client link")} title={t("Cabut tautan klien", "Revoke client link")} confirmText={t("Cabut tautan klien? Tautan langsung tidak dapat dibuka.", "Revoke the client link? It will stop working immediately.")}><Icon name="unlink" /></Submit>
            </form>
          ) : (
            <form action={shareModel}>
              <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="file_id" value={current.id} />
              <Submit className="act" aria-label={t("Buat tautan klien", "Create client link")} title={t("Buat tautan klien", "Create client link")}><Icon name="link" /></Submit>
            </form>
          ))}
          <a className="act" href={`/files/${current.id}`} aria-label={t(`Unduh ${current.name}`, `Download ${current.name}`)} title={t("Unduh", "Download")}><Icon name="download" /></a>
          <form action={deleteFile}>
            <input type="hidden" name="id" value={current.id} /><input type="hidden" name="from" value="model" />
            <Submit className="act danger" aria-label={t(`Hapus model ${current.name}`, `Delete model ${current.name}`)} title={t("Hapus", "Delete")} confirmText={t(`Hapus "${current.name}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${current.name}"? This cannot be undone.`)}><Icon name="trash" /></Submit>
          </form>
        </>
      )}>
      <div className="vc-stage">
        {waiting ? (
          <div className="room-empty vc-wait"><GenLoading label="Cooking" /></div>
        ) : current && store ? (
          <ModelViewer key={current.id} src={`/files/${current.id}`} name={current.name} bytes={current.size_bytes} extra={extra} auto={current.size_bytes + extra <= MODEL_AUTOLOAD_BYTES}
            edits={readModelEdits(conn, current.id)} save={saveModelEdits.bind(null, current.id)}
            objects={readModelObjects(conn, current.id).map(({ source, ...o }) => ({ ...o, src: `/files/${source}` }))}
            tools={{
              projectId: p.id, maxBytes: MAX_OBJECT_BYTES, sources: models.filter((m) => m.id !== current.id && m.size_bytes <= MAX_OBJECT_BYTES).map((m) => ({ id: m.id, name: m.name, bytes: m.size_bytes })),
              photo: genOn ? {
                maxBytes: MAX_PHOTO_BYTES, variants: TRIPO_VARIANTS.map((v) => ({ value: v.key, label: `${v.label} · ${rp(v.usd.image, getKurs(conn))}` })),
                making: makingFor(conn, current.id, user.id), make: photoObject.bind(null, current.id), state: photoState.bind(null, current.id),
              } : undefined,
              add: addObject.bind(null, current.id), resize: resizeObject.bind(null, current.id), remove: removeObject.bind(null, current.id), saveEdits: saveObjectEdits.bind(null, current.id),
            }} />
        ) : (
          <ParticleRing icon="cube" title={t("Belum ada model", "No models yet")}
            text={t("Unggah file .glb. Untuk SketchUp, ekspor ke GLB terlebih dahulu.", "Upload a .glb file. From SketchUp, export to GLB first.")} />
        )}
      </div>
      <div className="vc-box">
        {models.length > 0 && (
          <nav className="vc-tabs" aria-label={t("Pilih model", "Select model")}>
            {models.map((m) => (
              <Link key={m.id} href={`/projects/${p.id}/model?f=${m.id}`} aria-current={m.id === current?.id ? "page" : undefined} title={`${m.name} · ${t.bytes(m.size_bytes)} · ${t.date(m.uploaded_on, true)}${m.uploader ? ` · ${m.uploader}` : ""}`}>{m.name}</Link>
            ))}
          </nav>
        )}
        {share && (
          <div className="dw-link vc-link">
            <label htmlFor="model-link">{t("Tautan klien (berlaku hingga ", "Client link (valid until ")}{t.date(share.expires_at, true)}{t("). Siapa pun yang memiliki tautan ini dapat melihat model.", "). Anyone with this link can view the model.")}</label>
            <span className="vc-copy"><input id="model-link" readOnly value={shareUrl} /><CopyLink url={shareUrl} /></span>
          </div>
        )}
        {current && info?.ok && (
          <details className="vc-info">
            <summary className="muted num">
              {info.size ? sizeLabel(info.size) : t("Ukuran tidak diketahui", "Dimensions unknown")} · {info.meshes.toLocaleString(t.locale)}{t(" objek · ", " objects · ")}{info.triangles.toLocaleString(t.locale)}{t(" segitiga", " triangles")}{info.generator ? ` · ${info.generator}` : ""}
            </summary>
            {info.needs.length > 0 && <p className="muted m3d-note">{t("Butuh ekstensi: ", "Required extensions: ")}{info.needs.join(", ")}{t(". Jika model tidak tampil, ekspor ulang tanpa kompresi.", ". If the model does not display, export it again without compression.")}</p>}
            {info.parts.length > 0 && <p className="m3d-names"><b>{t("Komponen (", "Components (")}{info.parts.length}):</b> {info.parts.join(" · ")}</p>}
            {info.materials.length > 0 && <p className="m3d-names"><b>{t("Material (", "Materials (")}{info.materials.length}):</b> {info.materials.join(" · ")}</p>}
          </details>
        )}
        {current && info && !info.ok && <p className="muted m3d-note">{t("Ringkasan tidak tersedia: ", "Summary unavailable: ")}{t(info.error)}</p>}
        {lastFailed && (
          <div className="m3d-fail">
            <p className="m3d-note err-text" role="alert">{t("Pembuatan model 3D gagal: ", "3D generation failed: ")}{lastFailed.error ? t(lastFailed.error) : t("alasan tidak diketahui.", "unknown reason.")}</p>
            {retry && (
              <form action={retryModel}>
                <input type="hidden" name="project_id" value={p.id} />
                <input type="hidden" name="job_id" value={lastFailed.id} />
                <Submit className="small" pendingText={t("Mengambil…", "Retrieving…")}>{t("Ambil kembali", "Retrieve again")}</Submit>
              </form>
            )}
          </div>
        )}
        {genOn && <MediaPoller projectId={p.id} active={active} poll={pollMedia} />}
      </div>
      <Model3dForm action={generate3d} projectId={p.id} genOn={genOn} images={images} variants={mediaModel("tripo-i23d")?.variants ?? []} disabled={over} maxPrompt={TRIPO_MAX_PROMPT} maxBytes={MAX_FILE_BYTES} sent={jobs[0]?.id ?? 0}
        upload={store
          ? <FileUpload projectId={p.id} maxBytes={MAX_FILE_BYTES} latestId={models[0]?.id ?? 0} model label={t("Unggah model (.glb)", "Upload model (.glb)")} accept=".glb,model/gltf-binary" hint="" />
          : <span className="muted">{isSuperAdmin(user) ? t("Penyimpanan belum aktif (lihat README).", "Storage is not enabled (see README).") : t("Penyimpanan belum aktif. Hubungi admin.", "Storage is not enabled. Contact an admin.")}</span>} />
    </ChatRoom>
  );
}

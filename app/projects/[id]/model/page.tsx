import Link from "next/link";
import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { MAX_FILE_BYTES } from "@/lib/config";
import { db } from "@/lib/db";
import { ensureModelInfo, listModels, sizeLabel, type ModelInfo } from "@/lib/model3d";
import { objectStore, StoreError } from "@/lib/storage";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { FileUpload } from "@/lib/ui/FileUpload";
import { Icon } from "@/lib/ui/Icon";
import { ModelViewer } from "@/lib/ui/ModelViewer";
import { PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { deleteFile } from "../../../files/actions";
import { FeatureSwitch } from "@/lib/ui/FeatureSwitch";
import { canRetrySave, listJobs, mediaModel, mediaUsage, modelOn, sourceImages } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { GenLoading } from "@/lib/ui/GenLoading";
import { Model3dForm } from "@/lib/ui/Model3dForm";
import { TRIPO_MAX_PROMPT } from "@/lib/tripo";
import { MediaPoller } from "@/lib/ui/MediaForm";
import { pollMedia } from "../generate/actions";
import { generate3d, retryModel } from "./actions";
import { getT } from "@/lib/i18nServer";

// Model di atas ukuran ini tidak dimuat otomatis: pengguna menekan tombol dulu.
const AUTOLOAD_BYTES = 40 * 1024 * 1024;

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
  const current = models.find((m) => m.id === picked) ?? models[0];

  // Generate 3D (Tripo): butuh storage dan kunci Tripo. Job aktif tampil sebagai kotak tunggu di panggung,
  // kecuali pengguna sedang memilih model tertentu lewat tab.
  const provider = mediaProvider();
  const genOn = store !== null && modelOn(provider);
  const jobs = provider ? listJobs(conn, p.id, 5, ["model"]) : [];
  const active = jobs.filter((j) => j.status === "queued" || j.status === "running" || j.status === "saving").length;
  const lastFailed = jobs[0]?.status === "failed" ? jobs[0] : null;
  const retry = lastFailed !== null && genOn && canRetrySave(conn, lastFailed.id);
  const images = genOn ? sourceImages(conn, p.id) : [];
  const over = genOn && mediaUsage(conn).over;
  const waiting = active > 0 && !picked;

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

  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title={t("Model 3D", "3D model")}
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>} />
      <Flash searchParams={searchParams} errorsOnly />

      <section className="panel mbc vc room" aria-label={t("Model 3D", "3D model")}>
        <div className="vc-stage">
          {waiting ? (
            <div className="mbc-empty vc-wait"><GenLoading ratio="1:1" label={t("Membuat model 3D…", "Generating 3D model…")} /></div>
          ) : current && store ? (
            <ModelViewer key={current.id} src={`/files/${current.id}`} name={current.name} bytes={current.size_bytes} auto={current.size_bytes <= AUTOLOAD_BYTES} />
          ) : (
            <div className="empty mbc-empty">
              <Icon name="cube" />
              <b>{t("Belum ada model", "No models yet")}</b>
              <span className="muted">{t("Unggah file .glb. Untuk SketchUp, ekspor ke GLB terlebih dahulu.", "Upload a .glb file. From SketchUp, export to GLB first.")}</span>
            </div>
          )}
        </div>

        <div className="mbc-box">
          <div className="mbc-form vc-box">
            {models.length > 0 && (
              <nav className="vc-tabs" aria-label={t("Pilih model", "Select model")}>
                {models.map((m) => (
                  <Link key={m.id} href={`/projects/${p.id}/model?f=${m.id}`} aria-current={m.id === current?.id ? "page" : undefined} title={`${m.name} · ${t.bytes(m.size_bytes)} · ${t.date(m.uploaded_on, true)}${m.uploader ? ` · ${m.uploader}` : ""}`}>{m.name}</Link>
                ))}
              </nav>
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
            <Model3dForm action={generate3d} projectId={p.id} genOn={genOn} images={images} variants={mediaModel("tripo-i23d")?.variants ?? []} disabled={over} maxPrompt={TRIPO_MAX_PROMPT} maxBytes={MAX_FILE_BYTES} sent={jobs[0]?.id ?? 0}
              hidden={current && <><input type="hidden" name="id" value={current.id} /><input type="hidden" name="from" value="model" /></>}
              projectSwitch={<FeatureSwitch agency={p.agency} slug="model" projectId={p.id} icon />}
              upload={store
                ? <FileUpload projectId={p.id} maxBytes={MAX_FILE_BYTES} latestId={models[0]?.id ?? 0} model label={t("Unggah model (.glb)", "Upload model (.glb)")} accept=".glb,model/gltf-binary" hint="" icon />
                : <span className="muted">{isSuperAdmin(user) ? t("Penyimpanan belum aktif (lihat README).", "Storage is not enabled (see README).") : t("Penyimpanan belum aktif. Hubungi admin.", "Storage is not enabled. Contact an admin.")}</span>}
              tail={current && (
                <>
                  <a className="ic-act" href={`/files/${current.id}`} aria-label={t(`Unduh ${current.name}`, `Download ${current.name}`)} title={t("Unduh", "Download")}><Icon name="download" /></a>
                  <Submit className="ic-act danger" formAction={deleteFile} formNoValidate aria-label={t(`Hapus model ${current.name}`, `Delete model ${current.name}`)} title={t("Hapus", "Delete")} confirmText={t(`Hapus "${current.name}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${current.name}"? This cannot be undone.`)}><Icon name="trash" /></Submit>
                </>
              )} />
          </div>
        </div>
      </section>
    </>
  );
}

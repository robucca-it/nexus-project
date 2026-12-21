import Link from "next/link";
import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { MAX_FILE_BYTES } from "@/lib/config";
import { db } from "@/lib/db";
import { ensureModelInfo, listModels, sizeLabel, type ModelInfo } from "@/lib/model3d";
import { objectStore, StoreError } from "@/lib/storage";
import { fmtBytes, fmtDate } from "@/lib/util";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { FileUpload } from "@/lib/ui/FileUpload";
import { Icon } from "@/lib/ui/Icon";
import { ModelViewer } from "@/lib/ui/ModelViewer";
import { PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { deleteFile } from "../../../files/actions";
import { FeatureSwitch } from "@/lib/ui/FeatureSwitch";
import { listJobs, mediaUsage, modelOn, sourceImages } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { GenLoading } from "@/lib/ui/GenLoading";
import { IconSelect } from "@/lib/ui/IconSelect";
import { MediaPoller } from "@/lib/ui/MediaForm";
import { pollMedia } from "../generate/actions";
import { generate3d } from "./actions";

// Model di atas ukuran ini tidak dimuat otomatis: pengguna menekan tombol dulu.
const AUTOLOAD_BYTES = 40 * 1024 * 1024;

export default async function ModelPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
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
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title="Model 3D"
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>}>
        <FeatureSwitch agency={p.agency} slug="model" projectId={p.id} />
      </PageHeader>
      <Flash searchParams={searchParams} />

      <section className="panel mbc vc" aria-label="Model 3D">
        <div className="vc-stage">
          {waiting ? (
            <div className="mbc-empty vc-wait"><GenLoading ratio="1:1" label="Lagi bikin model 3D…" /></div>
          ) : current && store ? (
            <ModelViewer key={current.id} src={`/files/${current.id}`} name={current.name} bytes={current.size_bytes} auto={current.size_bytes <= AUTOLOAD_BYTES} />
          ) : (
            <div className="empty mbc-empty">
              <Icon name="cube" />
              <b>Belum ada model</b>
              <span className="muted">Upload file .glb. Dari SketchUp, ekspor ke GLB dulu.</span>
            </div>
          )}
        </div>

        <div className="mbc-box">
          <div className="mbc-form vc-box">
            {models.length > 0 && (
              <nav className="vc-tabs" aria-label="Pilih model">
                {models.map((m) => (
                  <Link key={m.id} href={`/projects/${p.id}/model?f=${m.id}`} aria-current={m.id === current?.id ? "page" : undefined} title={`${m.name} · ${fmtBytes(m.size_bytes)} · ${fmtDate(m.uploaded_on, true)}${m.uploader ? ` · ${m.uploader}` : ""}`}>{m.name}</Link>
                ))}
              </nav>
            )}
            {current && info?.ok && (
              <details className="vc-info">
                <summary className="muted num">
                  {info.size ? sizeLabel(info.size) : "Ukuran nggak diketahui"} · {info.meshes.toLocaleString("id-ID")} objek · {info.triangles.toLocaleString("id-ID")} segitiga{info.generator ? ` · ${info.generator}` : ""}
                </summary>
                {info.needs.length > 0 && <p className="muted m3d-note">Butuh ekstensi: {info.needs.join(", ")}. Kalau nggak muncul, ekspor ulang tanpa kompresi.</p>}
                {info.parts.length > 0 && <p className="m3d-names"><b>Komponen ({info.parts.length}):</b> {info.parts.join(" · ")}</p>}
                {info.materials.length > 0 && <p className="m3d-names"><b>Material ({info.materials.length}):</b> {info.materials.join(" · ")}</p>}
              </details>
            )}
            {current && info && !info.ok && <p className="muted m3d-note">Ringkasan nggak tersedia: {info.error}</p>}
            {lastFailed && <p className="m3d-note err-text" role="alert">Generate 3D gagal: {lastFailed.error ?? "alasan nggak diketahui."}</p>}
            {genOn && <MediaPoller projectId={p.id} active={active} poll={pollMedia} />}
            <div className="mbc-bar">
              {store
                ? <FileUpload projectId={p.id} maxBytes={MAX_FILE_BYTES} latestId={models[0]?.id ?? 0} model label="Upload model" accept=".glb,model/gltf-binary" hint="" />
                : <span className="muted">{isSuperAdmin(user) ? "Storage belum aktif (lihat README)." : "Storage lagi off. Kabari admin."}</span>}
              {genOn && (
                <form action={generate3d} className="mbc-gen3d">
                  <input type="hidden" name="project_id" value={p.id} />
                  <IconSelect name="source_file_id" required defaultValue="" icon="photo" label="Gambar"
                    placeholder={images.length ? "Pilih gambar" : "Belum ada gambar di Berkas"}
                    options={images.map((f) => ({ value: String(f.id), label: f.name }))} />
                  <Submit className="small" disabled={over || images.length === 0} title={over ? "Pagu generate bulan ini habis" : undefined}><Icon name="sparkle" />Generate 3D</Submit>
                </form>
              )}
              <span className="grow" />
              {current && (
                <>
                  <a className="btn ghost small" href={`/files/${current.id}`}>Unduh</a>
                  <form action={deleteFile}>
                    <input type="hidden" name="id" value={current.id} /><input type="hidden" name="from" value="model" />
                    <Submit className="small danger" aria-label={`Hapus model ${current.name}`} confirmText={`Hapus "${current.name}"? Nggak bisa dibalikin.`}><Icon name="trash" />Hapus</Submit>
                  </form>
                </>
              )}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

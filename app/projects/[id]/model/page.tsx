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
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { deleteFile } from "../../../files/actions";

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
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>} />
      <Flash searchParams={searchParams} />

      {current && store && (
        <div className="panel">
          <div className="ph2"><h2 className="fname">{current.name}</h2><a className="btn ghost small" href={`/files/${current.id}`}>Unduh</a></div>
          <ModelViewer key={current.id} src={`/files/${current.id}`} name={current.name} bytes={current.size_bytes} auto={current.size_bytes <= AUTOLOAD_BYTES} />
          {info?.ok ? (
            <>
              <dl className="facts m3d-facts">
                <div><dt>Ukuran model</dt><dd>{info.size ? sizeLabel(info.size) : "tidak diketahui"}</dd></div>
                <div><dt>Objek</dt><dd className="num">{info.meshes.toLocaleString("id-ID")}</dd></div>
                <div><dt>Segitiga</dt><dd className="num">{info.triangles.toLocaleString("id-ID")}</dd></div>
                {info.generator && <div><dt>Dibuat dengan</dt><dd>{info.generator}</dd></div>}
              </dl>
              <p className="muted m3d-note">Ukuran = lebar × kedalaman × tinggi kotak pembatas seluruh model, dibaca dari berkas dengan anggapan satuannya meter (standar glTF). Periksa pengaturan satuan saat ekspor bila angkanya janggal.</p>
              {info.needs.length > 0 && <p className="muted m3d-note">Model ini mewajibkan ekstensi: {info.needs.join(", ")}. Bila tidak tampil, ekspor ulang tanpa kompresi.</p>}
              {info.parts.length > 0 && <details className="disc"><summary>Komponen tingkat atas ({info.parts.length})</summary><p className="m3d-names">{info.parts.join(" · ")}</p></details>}
              {info.materials.length > 0 && <details className="disc"><summary>Material ({info.materials.length})</summary><p className="m3d-names">{info.materials.join(" · ")}</p></details>}
              <p className="muted m3d-note">Ringkasan ini ikut dibaca <Link href={`/projects/${p.id}/asisten`}>Asisten AI proyek</Link>, jadi Anda bisa bertanya tentang ukuran, komponen, dan material model. AI tidak melihat bentuk modelnya.</p>
            </>
          ) : info ? <p className="muted m3d-note">Ringkasan model tidak tersedia: {info.error}</p> : null}
        </div>
      )}

      <div className="panel">
        <div className="ph2"><h2>Model proyek</h2>{models.length > 0 && <span className="muted num">{models.length} model</span>}</div>
        {store
          ? <FileUpload projectId={p.id} maxBytes={MAX_FILE_BYTES} latestId={models[0]?.id ?? 0} model label="Unggah model" accept=".glb,model/gltf-binary"
            hint="Berkas .glb (glTF biner). Berkas .skp tidak bisa dibuka di browser: ekspor dari SketchUp sebagai GLB dulu." />
          : <p className="muted">{isSuperAdmin(user)
            ? "Penyimpanan berkas belum aktif, jadi model belum bisa diunggah atau ditampilkan (lihat README, bagian Berkas proyek)."
            : "Penyimpanan berkas sedang tidak aktif, jadi model belum bisa diunggah atau ditampilkan. Hubungi admin."}</p>}
        {models.length === 0 ? (store && <Empty title="Belum ada model">Unggah model 3D proyek ini sebagai GLB untuk dilihat dan diputar langsung di browser, juga di HP.</Empty>) : (
          <ul className="att-list">
            {models.map((m) => (
              <li key={m.id}>
                <span className="att-thumb" aria-hidden="true">3D</span>
                <span className="att-n">
                  {m.id === current?.id ? <b>{m.name}</b> : <Link href={`/projects/${p.id}/model?f=${m.id}`}>{m.name}</Link>}
                  <span className="muted num">{fmtBytes(m.size_bytes)} · {fmtDate(m.uploaded_on, true)}{m.uploader ? ` · ${m.uploader}` : ""}{m.id === current?.id ? " · sedang ditampilkan" : ""}</span>
                </span>
                <form action={deleteFile}>
                  <input type="hidden" name="id" value={m.id} /><input type="hidden" name="from" value="model" />
                  <Submit className="ib danger" aria-label={`Hapus model ${m.name}`} title="Hapus model" confirmText={`Hapus model "${m.name}"? Berkasnya ikut terhapus dan tidak bisa dikembalikan.`}><Icon name="trash" /></Submit>
                </form>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

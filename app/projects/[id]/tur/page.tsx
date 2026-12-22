import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { objectStore } from "@/lib/storage";
import { MAX_PANO_BYTES, tourScenes, tourShare } from "@/lib/tour";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { FileUpload } from "@/lib/ui/FileUpload";
import { Icon } from "@/lib/ui/Icon";
import { PageHeader } from "@/lib/ui/Page";
import { PanoViewer } from "@/lib/ui/PanoViewer";
import { Submit } from "@/lib/ui/Submit";
import { deleteFile } from "../../../files/actions";
import { renameTourScene, shareTour, unshareTour } from "./actions";
import { FeatureSwitch } from "@/lib/ui/FeatureSwitch";
import { getT } from "@/lib/i18nServer";

export default async function TourPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const t = await getT();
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
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title={t("Tur virtual 360°", "360° virtual tour")}
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>} />
      <Flash searchParams={searchParams} errorsOnly />

      <section className="panel mbc vc room" aria-label={t("Tur virtual 360°", "360° virtual tour")}>
        <div className="vc-stage">
          {scenes.length > 0 && storageOn ? (
            <PanoViewer scenes={scenes.map((s) => ({ id: s.id, title: s.title, src: `/files/${s.id}` }))} />
          ) : (
            <div className="empty mbc-empty">
              <Icon name="pano" />
              <b>{t("Belum ada panorama", "No panoramas yet")}</b>
              <span className="muted">{t("Foto 360° dengan rasio 2:1, maksimal ", "360° photos with a 2:1 ratio, up to ")}{t.bytes(MAX_PANO_BYTES)}{t(". Satu file per ruang.", ". One file per room.")}</span>
            </div>
          )}
        </div>

        <div className="mbc-box">
          <div className="mbc-form vc-box">
            {scenes.length > 0 && (
              <details className="vc-info">
                <summary className="muted">{t("Kelola ruang (", "Manage rooms (")}{scenes.length})</summary>
                <ul className="att-list pano-list">
                  {scenes.map((s, i) => (
                    <li key={s.id}>
                      <span className="att-thumb" aria-hidden="true">{i + 1}</span>
                      <form action={renameTourScene} className="att-n pano-name">
                        <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={s.id} />
                        <span className="row">
                          <input name="title" defaultValue={s.title} required maxLength={80} aria-label={t(`Nama ruang ${i + 1}`, `Room ${i + 1} name`)} />
                          <Submit className="small ghost" pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit>
                        </span>
                        <span className="muted num">{s.name} · {t.bytes(s.size_bytes)}{s.uploader ? ` · ${s.uploader}` : ""}</span>
                      </form>
                      <form action={deleteFile}>
                        <input type="hidden" name="id" value={s.id} /><input type="hidden" name="from" value="tur" />
                        <Submit className="ib danger" aria-label={t(`Hapus panorama ${s.title}`, `Delete panorama ${s.title}`)} title={t("Hapus panorama", "Delete panorama")} confirmText={t(`Hapus "${s.title}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${s.title}"? This cannot be undone.`)}><Icon name="trash" /></Submit>
                      </form>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {share && (
              <p className="dw-link vc-link">
                <label htmlFor="tur-link">{t("Tautan klien (berlaku hingga ", "Client link (valid until ")}{t.date(share.expires_at, true)}{t("). Siapa pun yang memiliki tautan ini dapat melihat tur.", "). Anyone with this link can view the tour.")}</label>
                <input id="tur-link" readOnly value={`${proto}://${host}/review/tur/${share.token}`} />
              </p>
            )}
            <div className="mbc-bar ic">
              <FeatureSwitch agency={p.agency} slug="tur" projectId={p.id} icon />
              {storageOn
                ? <FileUpload projectId={p.id} maxBytes={MAX_PANO_BYTES} latestId={scenes.at(-1)?.id ?? 0} pano label={t("Unggah panorama 360°", "Upload 360° panorama")} accept="image/jpeg,image/png,image/webp" hint="" icon />
                : <span className="muted">{isSuperAdmin(user) ? t("Penyimpanan belum aktif (lihat README).", "Storage is not enabled (see README).") : t("Penyimpanan belum aktif. Hubungi admin.", "Storage is not enabled. Contact an admin.")}</span>}
              <span className="grow" />
              {scenes.length > 0 && storageOn && (share ? (
                <form action={unshareTour}>
                  <input type="hidden" name="project_id" value={p.id} />
                  <Submit className="ic-act danger" aria-label={t("Cabut tautan klien", "Revoke client link")} title={t("Cabut tautan klien", "Revoke client link")} confirmText={t("Cabut tautan klien? Tautan langsung tidak dapat dibuka.", "Revoke the client link? It will stop working immediately.")}><Icon name="unlink" /></Submit>
                </form>
              ) : (
                <form action={shareTour}>
                  <input type="hidden" name="project_id" value={p.id} />
                  <Submit className="ic-act" aria-label={t("Buat tautan klien", "Create client link")} title={t("Buat tautan klien", "Create client link")}><Icon name="link" /></Submit>
                </form>
              ))}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

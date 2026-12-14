import { notFound } from "next/navigation";
import { after } from "next/server";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { activeJobs, listJobs, MAX_PROMPT, mediaModel, OFFERED_MODELS, mediaUsage, sourceImages, syncJobs, type MediaJob } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { objectStore } from "@/lib/storage";
import { fmtDate } from "@/lib/util";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { MediaForm, MediaPoller } from "@/lib/ui/MediaForm";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { cancel, generate, pollMedia } from "./actions";

const usd = (n: number) => `US$ ${n.toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const STATUS: Record<MediaJob["status"], [tone: string, label: string]> = {
  queued: ["orange", "Antre"], running: ["blue", "Diproses"], saving: ["blue", "Menyimpan hasil"], done: ["green", "Selesai"], failed: ["red", "Gagal"], cancelled: ["gray", "Dibatalkan"],
};

export default async function GeneratePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id } = await params;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as { id: number; code: string; agency: string; title: string; client: string } | undefined;
  if (!p || !canAccess(user, p.agency)) notFound();
  const store = objectStore();
  const provider = mediaProvider();
  const on = store !== null && provider !== null;
  const usage = mediaUsage(conn);
  const jobs = listJobs(conn, p.id);
  const active = activeJobs(conn, p.id);
  // Job proyek lain yang halamannya tidak sedang dibuka ikut dimajukan di sini, setelah jawaban terkirim.
  if (on) after(() => syncJobs(conn, store, provider, null, 4).catch((e) => console.error("[media] sapuan gagal:", e)));

  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title="Generate" icon="sparkle"
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>} />
      <Flash searchParams={searchParams} />

      {!on ? (
        <div className="panel">
          <Empty title="Generate belum aktif">
            {isSuperAdmin(user)
              ? <>Butuh dua hal di server: penyimpanan berkas (S3_*) dan kunci penyedia (FAL_KEY). Langkahnya ada di README, bagian &quot;Generate gambar dan video&quot;. {store === null ? "Penyimpanan berkas belum aktif. " : ""}{provider === null ? "Kunci penyedia belum dipasang." : ""}</>
              : "Fitur ini belum diaktifkan di server. Hubungi super admin."}
          </Empty>
        </div>
      ) : (
        <div className="panel">
          <div className="ph2"><h2>Permintaan baru</h2><span className={usage.over ? "num overdue" : "muted num"}>Bulan ini {usd(usage.spentUsd)} dari pagu {usd(usage.budgetUsd)}</span></div>
          {usage.over && <div className="alert err">Pagu generate bulan ini sudah tercapai. Super admin bisa menaikkannya di halaman Pemakaian AI.</div>}
          <MediaForm action={generate} projectId={p.id} models={OFFERED_MODELS.map(({ key, label, kind, source, ratios, durations, audio, note }) => ({ key, label, kind, source, ratios, durations, audio, note }))} images={sourceImages(conn, p.id)} maxPrompt={MAX_PROMPT} disabled={usage.over} />
          <p className="muted gen-note">Deskripsi dan gambar acuan dikirim ke penyedia AI (fal.ai) untuk diproses: jangan masukkan data rahasia klien. Hasil AI bisa keliru atau menyerupai karya lain; periksa sebelum dipakai untuk klien.</p>
        </div>
      )}

      <div className="panel">
        <div className="ph2"><h2>Riwayat</h2>{jobs.length > 0 && <span className="muted num">{jobs.length} terbaru</span>}</div>
        {on && <MediaPoller projectId={p.id} active={active} poll={pollMedia} />}
        {jobs.length === 0 ? (
          <Empty title="Belum ada hasil">Gambar dan video yang dibuat di sini otomatis tersimpan di Berkas proyek, jadi bisa dipakai di moodboard, lampiran konten, dan presentasi.</Empty>
        ) : (
          <ul className="gen-list">
            {jobs.map((j) => {
              const [tone, label] = STATUS[j.status];
              const m = mediaModel(j.model);
              return (
                <li key={j.id} id={`g${j.id}`}>
                  <div className={j.file_id === null ? "gen-prev empty" : "gen-prev"}>
                    {j.file_id === null ? <span className="muted">{j.status === "done" ? "Berkas sudah dihapus" : j.kind === "image" ? "Gambar" : "Video"}</span>
                      : j.kind === "image"
                        // eslint-disable-next-line @next/next/no-img-element -- berkas privat lewat /files (redirect bertanda tangan), bukan aset statis
                        ? <a href={`/files/${j.file_id}`} target="_blank" rel="noreferrer"><img src={`/files/${j.file_id}`} alt={`Hasil: ${j.prompt.slice(0, 80)}`} loading="lazy" /></a>
                        : <video src={`/files/${j.file_id}`} controls preload="metadata" playsInline />}
                  </div>
                  <div className="gen-info">
                    <p className="gen-prompt">{j.prompt}</p>
                    <p className="muted num">
                      {m?.label ?? j.model}{j.params.ratio ? ` · ${j.params.ratio}` : ""}{j.params.duration ? ` · ${j.params.duration} detik` : ""}{j.params.audio ? " · dengan suara" : ""}{j.source_name ? ` · acuan: ${j.source_name}` : ""}
                    </p>
                    <p className="muted num">{j.user ?? "Akun terhapus"} · {fmtDate(j.created_on, true)} {j.created_time} WIB · perkiraan {usd(j.est_usd)}{j.status === "failed" || j.status === "cancelled" ? " (tidak dihitung)" : ""}</p>
                    {j.error && <p className="gen-err">{j.error}</p>}
                    <div className="row">
                      <span className={`tag dot t-${tone}`}>{label}</span>
                      {j.file_id !== null && <a className="btn ghost small" href={`/files/${j.file_id}`}>Unduh</a>}
                      {on && (j.status === "queued" || j.status === "running") && (
                        <form action={cancel}>
                          <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="id" value={j.id} />
                          <Submit className="small ghost" pendingText="Membatalkan">Batalkan</Submit>
                        </form>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}

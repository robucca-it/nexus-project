import { notFound } from "next/navigation";
import { getKurs, rp } from "@/lib/money";
import { after } from "next/server";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { activeJobs, availableModels, listJobs, MAX_PROMPT, mediaModel, mediaUsage, sourceImages, syncJobs, type MediaJob } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { objectStore } from "@/lib/storage";
import { fmtDate } from "@/lib/util";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { MediaForm, MediaPoller } from "@/lib/ui/MediaForm";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Icon } from "@/lib/ui/Icon";
import { ScrollEnd } from "@/lib/ui/ScrollEnd";
import { Submit } from "@/lib/ui/Submit";
import { cancel, generate, pollMedia } from "./actions";
import { FeatureSwitch } from "@/lib/ui/FeatureSwitch";

const WAIT: Partial<Record<MediaJob["status"], string>> = { queued: "Antre…", running: "Lagi dibuat…", saving: "Menyimpan…" };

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
  const kurs = getKurs(conn);
  const jobs = listJobs(conn, p.id);
  const active = activeJobs(conn, p.id);
  // Job proyek lain yang halamannya tidak sedang dibuka ikut dimajukan di sini, setelah jawaban terkirim.
  if (on) after(() => syncJobs(conn, store, provider, null, 4).catch((e) => console.error("[media] sapuan gagal:", e)));

  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title="Generate" icon="sparkle"
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>}>
        {!on && <FeatureSwitch agency={p.agency} slug="generate" projectId={p.id} />}
      </PageHeader>
      <Flash searchParams={searchParams} />

      {!on ? (
        <div className="panel">
          <Empty title="Generate belum aktif">
            {isSuperAdmin(user)
              ? <>{store === null ? "Storage (S3_*) belum aktif. " : ""}{provider === null ? "GEMINI_API_KEY atau HF_CREDENTIALS belum dipasang." : ""}</>
              : "Kabari super admin untuk mengaktifkannya."}
          </Empty>
        </div>
      ) : (
        <section className="panel mbc room" aria-label="Generate">
          <div className="room-top"><FeatureSwitch agency={p.agency} slug="generate" projectId={p.id} /></div>
          <div className="chat-log mbc-log">
            {jobs.length === 0 && (
              <div className="empty mbc-empty">
                <Icon name="sparkle" />
                <b>Belum ada hasil</b>
                <span className="muted">Tulis deskripsi gambar di bawah.</span>
              </div>
            )}
            {[...jobs].reverse().map((j) => <Job key={j.id} j={j} projectId={p.id} kurs={kurs} />)}
            <MediaPoller projectId={p.id} active={active} poll={pollMedia} />
            <ScrollEnd n={jobs.length} />
          </div>
          <div className="mbc-box">
            {usage.over && <div className="alert err">Pagu bulan ini udah habis.</div>}
            <MediaForm action={generate} projectId={p.id} models={availableModels(provider).map(({ key, label, kind, source, ratios, durations, audio, note }) => ({ key, label, kind, source, ratios, durations, audio, note }))} images={sourceImages(conn, p.id)} maxPrompt={MAX_PROMPT} disabled={usage.over} />
            <div className="mbc-foot">
              <span className="muted mbc-cost">Dikirim ke Google atau Higgsfield sesuai model, jangan masukin data rahasia klien.</span>
              <span className={usage.over ? "num overdue mbc-cost" : "muted num mbc-cost"}>Bulan ini {rp(usage.spentUsd, kurs)} / {rp(usage.budgetUsd, kurs)}</span>
            </div>
          </div>
        </section>
      )}
    </>
  );
}

function Job({ j, projectId, kurs }: { j: MediaJob; projectId: number; kurs: number }) {
  const m = mediaModel(j.model);
  const meta = [m?.label ?? j.model, j.params.ratio, j.params.duration ? `${j.params.duration} detik` : null, j.params.audio ? "dengan suara" : null, j.source_name ? `acuan: ${j.source_name}` : null].filter(Boolean).join(" · ");
  const wait = WAIT[j.status];
  return (
    <>
      <div className="msg user" id={`g${j.id}`}>
        <span className="who">{j.user ?? "Akun terhapus"} · {fmtDate(j.created_on, true)} {j.created_time}</span>
        <div className="body">{j.prompt}<span className="mbc-src">{"\n"}{meta}</span></div>
      </div>
      <div className="msg assistant">
        <span className="who num">AI · perkiraan {rp(j.est_usd, kurs)}{j.status === "failed" || j.status === "cancelled" ? " (nggak dihitung)" : ""}</span>
        {j.file_id !== null ? (
          <div className="body mbc-media">
            {j.kind === "image"
              // eslint-disable-next-line @next/next/no-img-element -- berkas privat lewat /files (redirect bertanda tangan), bukan aset statis
              ? <a href={`/files/${j.file_id}`} target="_blank" rel="noreferrer" className="mbc-img"><img src={`/files/${j.file_id}`} alt={`Hasil: ${j.prompt.slice(0, 80)}`} loading="lazy" /></a>
              : <video className="mbc-vid" src={`/files/${j.file_id}`} controls preload="metadata" playsInline />}
            <div className="mbc-act"><a className="btn ghost small" href={`/files/${j.file_id}`}>Unduh</a></div>
          </div>
        ) : wait ? (
          <div className="body mbc-wait">
            <span className="spin" aria-hidden="true" />{wait}
            {(j.status === "queued" || j.status === "running") && (
              <form action={cancel}>
                <input type="hidden" name="project_id" value={projectId} /><input type="hidden" name="id" value={j.id} />
                <Submit className="small ghost" pendingText="Membatalkan…">Batalkan</Submit>
              </form>
            )}
          </div>
        ) : j.status === "failed" ? (
          <div className="body mbc-err">Gagal: {j.error ?? "tanpa keterangan"}</div>
        ) : (
          <div className="body muted">{j.status === "cancelled" ? "Dibatalkan" : "File sudah dihapus"}</div>
        )}
      </div>
    </>
  );
}

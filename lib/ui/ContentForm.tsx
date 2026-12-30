"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { requestUpload } from "@/app/files/actions";
import { createContent, draftCaption } from "@/app/projects/[id]/konten/actions";
import { CONTENT_PLATFORMS } from "../config";
import { Icon } from "./Icon";
import { useT } from "./Lang";
import { PickedFiles } from "./PickedFiles";
import { TimeInput } from "./TimeInput";
import { confirmWithRetry, OFFLINE, putFile, UploadError } from "./uploadClient";
import { Toast } from "./Toast";

/** Jenis file yang bisa tayang di Instagram dan TikTok (lib/socialSchedule.ts planPost). */
export const VISUAL_ACCEPT = "image/jpeg,image/png,image/webp,video/mp4,video/quicktime";

/** Isian satu konten, dipakai form tambah dan form ubah. Sora hanya mengisi kolom caption; tim yang menyimpan. */
export function ContentFields({ projectId, n, idea = "", date, min, time = "", platform = CONTENT_PLATFORMS[0], caption: saved = "" }: {
  projectId: number; n: string; idea?: string; date: string; /** Tanggal paling awal yang bisa dipilih. */ min?: string; time?: string; platform?: string; caption?: string;
}) {
  const t = useT();
  const [caption, setCaption] = useState(saved);
  const [before, setBefore] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const platforms: string[] = [...CONTENT_PLATFORMS];
  if (!platforms.includes(platform)) platforms.unshift(platform);

  async function ask(form: HTMLFormElement | null) {
    if (!form || busy) return;
    const fd = new FormData(form);
    setBusy(true);
    setError(null);
    try {
      const r = await draftCaption({ projectId, platform: String(fd.get("platform")), idea: String(fd.get("idea")), caption });
      if (!r.ok) return setError(r.error);
      setBefore(caption);
      setCaption(r.caption);
    } catch {
      setError(OFFLINE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <label htmlFor={`id${n}`}>{t("Ide", "Idea")}</label>
      <input id={`id${n}`} name="idea" required maxLength={500} defaultValue={idea} placeholder={t("Contoh: promo akhir tahun, dua gelas satu harga", "Example: year-end promo, two cups for the price of one")} />
      <div className="grid2 kt-when">
        <div><label htmlFor={`pl${n}`}>Platform</label><select id={`pl${n}`} name="platform" defaultValue={platform}>{platforms.map((x) => <option key={x}>{x}</option>)}</select></div>
        <div className="w7"><label htmlFor={`dt${n}`}>{t("Tanggal tayang", "Publish date")}</label><input id={`dt${n}`} type="date" name="publish_date" required min={min} defaultValue={date} /></div>
        <div className="w5"><label htmlFor={`jm${n}`}>{t("Jam (WIB)", "Time (WIB)")}</label><TimeInput id={`jm${n}`} name="publish_time" defaultValue={time} /></div>
      </div>
      <div className="cap-h">
        <label htmlFor={`cp${n}`}>Caption</label>
        {before !== null && !busy && <button type="button" className="small ghost" onClick={() => { setCaption(before); setBefore(null); }}>{t("Kembalikan", "Undo")}</button>}
        <button type="button" className="ai small" disabled={busy} aria-busy={busy || undefined} onClick={(e) => ask(e.currentTarget.form)}>
          {busy ? <span className="spin" aria-hidden="true" /> : <Icon name="sparkle" />}{busy ? t("Menulis…", "Writing…") : caption.trim() ? t("Perbaiki dengan Sora", "Improve with Sora") : t("Buat dengan Sora", "Write with Sora")}
        </button>
      </div>
      <textarea id={`cp${n}`} name="caption" rows={7} maxLength={5000} value={caption} data-saved={saved} readOnly={busy} onChange={(e) => setCaption(e.target.value)} />
      {error && <Toast onClose={() => setError(null)}>{t(error)}</Toast>}
    </>
  );
}

/** Form Tambah konten: datanya disimpan dulu, lalu visualnya diunggah berurutan ke konten itu (urutan = urutan carousel). */
export function AddContent({ projectId, date, today, maxBytes, storage }: { projectId: number; date: string; today: string; maxBytes: number; storage: boolean }) {
  const t = useT();
  const router = useRouter();
  const [files, setFiles] = useState<File[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = status !== null;

  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  async function upload(contentId: number, file: File, onPct: (pct: number) => void) {
    const r = await requestUpload({ projectId, contentId, name: file.name, mime: file.type, size: file.size });
    if (!r.ok) throw new UploadError(r.error);
    await putFile(r.put, file, onPct, () => {});
    const c = await confirmWithRetry(r.id);
    if (!c.ok) throw new UploadError(c.error);
  }

  // onSubmit, bukan action: React mengosongkan form setelah action selesai, juga saat ditolak.
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const bad = files.find((f) => f.size === 0 || f.size > maxBytes);
    if (bad) return setError(bad.size === 0 ? t(`"${bad.name}" kosong.`, `"${bad.name}" is empty.`) : t(`"${bad.name}" melebihi batas ${t.bytes(maxBytes)}.`, `"${bad.name}" exceeds the ${t.bytes(maxBytes)} limit.`));
    const fd = new FormData(e.currentTarget);
    fd.delete("visual"); // isi file langsung ke penyimpanan, tidak lewat server
    setStatus(t("Menyimpan…", "Saving…"));
    let r: Awaited<ReturnType<typeof createContent>>;
    try {
      r = await createContent(fd);
    } catch {
      setStatus(null);
      return setError(OFFLINE);
    }
    if (!r.ok) {
      setStatus(null);
      return setError(t(r.error));
    }
    const failed: string[] = [];
    for (const [i, f] of files.entries()) {
      const show = (pct: number) => setStatus(t(`Mengunggah ${i + 1}/${files.length} · ${pct}%`, `Uploading ${i + 1}/${files.length} · ${pct}%`));
      show(0);
      try {
        await upload(r.id, f, show);
      } catch (x) {
        failed.push(`${f.name}: ${t(x instanceof UploadError ? x.message : OFFLINE)}`);
      }
    }
    setStatus(null);
    setFiles([]);
    // Berhasil: kembali ke papan di hari itu. Ada visual yang gagal: buka kontennya supaya bisa diunggah ulang.
    router.replace(`/projects/${projectId}/konten?m=${r.date.slice(0, 7)}&${failed.length
      ? `open=${r.id}&err=${encodeURIComponent(t(`Konten tersimpan, tetapi visual belum terunggah. ${failed.join(" ")}`, `Content saved, but some visuals were not uploaded. ${failed.join(" ")}`))}`
      : `d=${r.date}&ok=${encodeURIComponent(t("Konten ditambahkan.", "Content added."))}`}`, { scroll: false });
  }

  return (
    <form data-guard onSubmit={submit}>
      <input type="hidden" name="project_id" value={projectId} />
      {storage && (
        <div className="upl">
          <div className="row">
            <label className="btn"><input type="file" name="visual" multiple accept={VISUAL_ACCEPT} disabled={busy}
              onChange={(e) => { const add = Array.from(e.target.files ?? []); e.target.value = ""; setFiles((xs) => [...xs, ...add]); }} /><Icon name="upload" />{t("Pilih visual", "Choose visuals")}</label>
            <span className="muted">{t("Gambar atau video.", "Image or video.")}</span>
          </div>
          {files.length > 0 && <PickedFiles files={files} disabled={busy} onRemove={(i) => setFiles((xs) => xs.filter((_, n) => n !== i))} />}
        </div>
      )}
      <ContentFields projectId={projectId} n="baru" date={date} min={today} />
      {error && <Toast onClose={() => setError(null)}>{error}</Toast>}
      <div className="row fr" style={{ marginTop: 14 }}>
        <button disabled={busy} aria-busy={busy || undefined}>{busy && <span className="spin" aria-hidden="true" />}{status ?? t("Tambah konten", "Add content")}</button>
      </div>
    </form>
  );
}

/** Salin tautan klien. Bila browser menolak akses papan klip, tautannya tetap bisa disalin dari kolom di atas daftar. */
export function CopyLink({ url, className = "small" }: { url: string; className?: string }) {
  const t = useT();
  const [done, setDone] = useState<boolean | null>(null);
  useEffect(() => {
    if (done === null) return;
    const timer = setTimeout(() => setDone(null), 2500);
    return () => clearTimeout(timer);
  }, [done]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setDone(true);
    } catch {
      setDone(false);
    }
  };
  return <button type="button" className={className} onClick={copy} aria-live="polite"><Icon name={done ? "check" : "copy"} />{done === null ? t("Salin tautan", "Copy link") : done ? t("Tersalin", "Copied") : t("Gagal menyalin", "Copy failed")}</button>;
}

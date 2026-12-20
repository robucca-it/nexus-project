"use client";

import { Fragment, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { Submit } from "./Submit";

export type MediaModelView = { key: string; label: string; kind: "image" | "video"; source: boolean; ratios: readonly string[] | null; durations: readonly number[] | null; audio: boolean; note: string };

// Kotak tulis Generate (gaya chat): kolom yang tampil mengikuti jenis yang dipilih. Server tetap memeriksa semuanya.
export function MediaForm({ action, projectId, models, images, maxPrompt, disabled }: {
  action: (fd: FormData) => void | Promise<void>; projectId: number; models: MediaModelView[]; images: { id: number; name: string }[]; maxPrompt: number; disabled?: boolean;
}) {
  const [key, setKey] = useState(models[0].key);
  const m = models.find((x) => x.key === key) ?? models[0];
  const noSource = m.source && images.length === 0;
  return (
    <form action={action} className="mbc-form">
      <input type="hidden" name="project_id" value={projectId} />
      <textarea name="prompt" required minLength={3} maxLength={maxPrompt} rows={2} aria-label={m.source ? "Instruksi" : "Deskripsi"}
        placeholder={m.kind === "video" ? "Contoh: kamera pelan masuk ke kafe industrial pas senja" : m.source ? "Contoh: dinding jadi bata ekspos, cahaya sore" : "Contoh: fasad kafe industrial dua lantai, kaca besar, cahaya senja"} />
      <div className="mbc-bar">
        <select name="model" value={key} onChange={(e) => setKey(e.target.value)} aria-label="Jenis">
          <optgroup label="Gambar">{models.filter((x) => x.kind === "image").map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</optgroup>
          {models.some((x) => x.kind === "video") && <optgroup label="Video">{models.filter((x) => x.kind === "video").map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</optgroup>}
        </select>
        <Fragment key={m.key}>
        {m.source && (
          <select name="source_file_id" required defaultValue="" aria-label="Gambar acuan">
            <option value="" disabled>{images.length ? "Pilih acuan" : "Belum ada gambar di Berkas"}</option>
            {images.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        )}
        {m.ratios && <select name="ratio" defaultValue={m.ratios[0]} aria-label="Rasio">{m.ratios.map((r) => <option key={r} value={r}>{r}</option>)}</select>}
        {m.durations && <select name="duration" defaultValue={m.durations[0]} aria-label="Durasi">{m.durations.map((d) => <option key={d} value={d}>{d} detik</option>)}</select>}
        {m.audio && <label className="gen-check"><input type="checkbox" name="audio" value="1" /> Suara</label>}
        </Fragment>
        <span className="grow" />
        <Submit className="small ai" disabled={disabled || noSource} pendingText="Mengirim…"><Icon name="sparkle" />Generate</Submit>
      </div>
    </form>
  );
}

// Selama ada job aktif: minta server memajukan job tiap beberapa detik, lalu muat ulang daftar.
export function MediaPoller({ projectId, active, poll }: { projectId: number; active: number; poll: (projectId: number) => Promise<{ active: number }> }) {
  const router = useRouter();
  useEffect(() => {
    if (active === 0) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        await poll(projectId);
      } catch {
        // Jaringan putus sesaat: coba lagi di putaran berikutnya.
      }
      if (stop) return;
      router.refresh();
      timer = setTimeout(tick, 5000);
    };
    timer = setTimeout(tick, 3000);
    return () => { stop = true; clearTimeout(timer); };
  }, [active, projectId, poll, router]);
  return active > 0 ? <p className="muted gen-live" role="status"><span className="spin" aria-hidden="true" />{active} lagi diproses…</p> : null;
}

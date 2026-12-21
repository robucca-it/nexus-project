"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { Submit } from "./Submit";
import { IconSelect } from "./IconSelect";
import { TypingTextarea } from "./TypingTextarea";

export type MediaModelView = { key: string; label: string; kind: "image" | "video"; source: boolean; ratios: readonly string[] | null; durations: readonly number[] | null; audio: boolean; note: string };

const EXAMPLES = {
  image: [
    "Fasad kafe industrial dua lantai, kaca besar, cahaya senja…",
    "Villa tropis dengan kolam renang, atap landai, kayu dan batu alam…",
    "Interior kantor kreatif, rak kayu, banyak tanaman, cahaya pagi…",
  ],
  edit: [
    "Dinding jadi bata ekspos, cahaya sore…",
    "Ganti lantai jadi kayu terang, tambah tanaman di sudut…",
  ],
  video: [
    "Kamera pelan masuk ke kafe industrial pas senja…",
    "Drone mengitari villa tropis saat matahari terbit…",
  ],
};

// Kotak tulis Generate (gaya ruang chat, sama dengan Moodboard): pilihan jadi tombol ikon, kolom
// mengikuti jenis yang dipilih. Server tetap memeriksa semuanya.
export function MediaForm({ action, projectId, models, images, maxPrompt, disabled, projectSwitch }: {
  action: (fd: FormData) => void | Promise<void>; projectId: number; models: MediaModelView[]; images: { id: number; name: string }[]; maxPrompt: number; disabled?: boolean;
  projectSwitch?: ReactNode;
}) {
  const [key, setKey] = useState(models[0].key);
  const [audio, setAudio] = useState(false);
  const m = models.find((x) => x.key === key) ?? models[0];
  const noSource = m.source && images.length === 0;
  const examples = m.kind === "video" ? EXAMPLES.video : m.source ? EXAMPLES.edit : EXAMPLES.image;
  return (
    <form action={action} className="mbc-form">
      <input type="hidden" name="project_id" value={projectId} />
      <TypingTextarea name="prompt" required minLength={3} maxLength={maxPrompt} rows={2} aria-label={m.source ? "Instruksi" : "Deskripsi"}
        placeholder={m.source ? "Tulis perubahan yang kamu mau…" : "Tulis deskripsi gambar atau video…"} examples={examples} />
      <div className="mbc-bar ic">
        {projectSwitch}
        <IconSelect name="model" defaultValue={key} onChange={setKey} icon={m.kind === "video" ? "video" : "photo"} label="Model"
          options={models.map((x) => ({ value: x.key, label: x.label, group: x.kind === "video" ? "Video" : "Gambar" }))} />
        <Fragment key={m.key}>
        {m.source && (
          <IconSelect name="source_file_id" required defaultValue="" icon="upload" label="Gambar acuan"
            placeholder={images.length ? "Pilih acuan" : "Belum ada gambar di Berkas"}
            options={images.map((f) => ({ value: String(f.id), label: f.name }))} />
        )}
        {m.ratios && <IconSelect name="ratio" defaultValue={m.ratios[0]} icon="ratio" label="Rasio" options={[...m.ratios]} />}
        {m.durations && <IconSelect name="duration" defaultValue={String(m.durations.includes(5) ? 5 : m.durations[0])} icon="clock" label="Durasi"
          options={m.durations.map((d) => ({ value: String(d), label: `${d} detik` }))} />}
        {m.audio && (
          <label className={`icsel${audio ? " on" : ""}`} title={audio ? "Dengan suara" : "Tanpa suara"}>
            <Icon name="sound" />
            <input type="checkbox" name="audio" value="1" checked={audio} onChange={(e) => setAudio(e.target.checked)} aria-label="Dengan suara" />
          </label>
        )}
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

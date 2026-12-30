"use client";

import { Fragment, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BoardAttach } from "./BoardAttach";
import { Icon } from "./Icon";
import { Submit } from "./Submit";
import { IconSelect } from "./IconSelect";
import { TypingTextarea } from "./TypingTextarea";
import { useT } from "./Lang";
import { m } from "../i18n";
import type { BrandChoices } from "../mediaBrand";

export type MediaModelView = { key: string; label: string; kind: "image" | "video"; source: boolean; pair: string | null; ratios: readonly string[] | null; durations: readonly number[] | null; audio: boolean; note: string };

const EXAMPLES = {
  image: [
    m("Fasad kafe industrial dua lantai, kaca besar, cahaya senja…", "Two-storey industrial café facade, large glass panels, dusk light…"),
    m("Villa tropis dengan kolam renang, atap landai, kayu dan batu alam…", "Tropical villa with a swimming pool, sloped roof, wood and natural stone…"),
    m("Interior kantor kreatif, rak kayu, banyak tanaman, cahaya pagi…", "Creative office interior, wooden shelves, lots of plants, morning light…"),
  ],
  edit: [
    m("Dinding jadi bata ekspos, cahaya sore…", "Change the wall to exposed brick, afternoon light…"),
    m("Ganti lantai jadi kayu terang, tambah tanaman di sudut…", "Change the floor to light wood, add plants in the corner…"),
  ],
  video: [
    m("Kamera bergerak pelan ke dalam kafe industrial saat senja…", "Slow camera push into an industrial café at dusk…"),
    m("Drone mengitari villa tropis saat matahari terbit…", "Drone orbiting a tropical villa at sunrise…"),
  ],
};

// Kotak tulis Pembuatan media (sama dengan ruang chat lain): pilihan jadi tombol ikon, kolom
// mengikuti jenis yang dipilih. Server tetap memeriksa semuanya.
// Gambar acuan: diunggah lewat tombol unggah (BoardAttach) atau dipilih dari gambar proyek. Begitu ada unggahan,
// jenis teks berpindah ke pasangannya yang mengolah gambar (`pair`) dan kembali saat lampiran dilepas atau terkirim.
export function MediaForm({ action, projectId, models, brands, images, maxBytes, sent, maxPrompt, disabled }: {
  action: (fd: FormData) => void | Promise<void>; projectId: number; models: MediaModelView[]; /** Hanya di ruang tanpa brand. */ brands: BrandChoices; images: { id: number; name: string }[]; maxBytes: number; sent: number; maxPrompt: number; disabled?: boolean;
}) {
  const t = useT();
  const [key, setKey] = useState(models[0].key);
  const [audio, setAudio] = useState(false);
  const m = models.find((x) => x.key === key) ?? models[0];
  const [att, setAtt] = useState(false);
  const [auto, setAuto] = useState(false);
  const noSource = m.source && !att && images.length === 0;
  const canAttach = models.some((x) => x.source);
  function onAttach(has: boolean) {
    setAtt(has);
    if (has && !m.source) {
      setKey(m.pair ?? models.find((x) => x.source)!.key);
      setAuto(true);
    } else if (!has && auto) {
      setKey(models.find((x) => x.pair === key)?.key ?? models[0].key);
      setAuto(false);
    }
  }
  const examples = m.kind === "video" ? EXAMPLES.video : m.source ? EXAMPLES.edit : EXAMPLES.image;
  return (
    <form action={action} className="chat-form bar">
      <input type="hidden" name="project_id" value={projectId} />
      <IconSelect key={String(att)} name="model" defaultValue={key} onChange={setKey} icon={m.kind === "video" ? "video" : "photo"} label="Model"
        options={models.filter((x) => !att || x.source).map((x) => ({ value: x.key, label: t(x.label), group: x.kind === "video" ? "Video" : t("Gambar", "Image") }))} />
      {canAttach && <BoardAttach projectId={projectId} maxBytes={maxBytes} sent={sent} label={t("Unggah gambar", "Upload image")} onState={(id, busy) => onAttach(busy || id !== null)} />}
      {brands.options.length > 0 && (
        <IconSelect key={`b${brands.last ?? 0}`} name="brand_id" defaultValue={String(brands.last ?? 0)} icon="brand" label="Brand"
          options={[{ value: "0", label: t("Tanpa brand", "No brand") }, ...brands.options.map((b) => ({ value: String(b.id), label: b.name }))]} />
      )}
      <Fragment key={m.key}>
      {m.source && !att && (
        <IconSelect name="source_file_id" required defaultValue="" icon="projects" label={t("Gambar proyek", "Project image")}
          placeholder={images.length ? t("Pilih gambar", "Select an image") : t("Belum ada gambar di Berkas", "No images in Files yet")}
          options={images.map((f) => ({ value: String(f.id), label: f.name }))} />
      )}
      {m.ratios && <IconSelect name="ratio" defaultValue="auto" icon="ratio" label={t("Rasio", "Aspect ratio")} options={[{ value: "auto", label: t("Otomatis", "Automatic") }, ...m.ratios]} />}
      {m.durations && <IconSelect name="duration" defaultValue={String(m.durations.includes(5) ? 5 : m.durations[0])} icon="clock" label={t("Durasi", "Duration")}
        options={m.durations.map((d) => ({ value: String(d), label: t(`${d} detik`, `${d} seconds`) }))} />}
      {m.audio && (
        <label className={`icsel${audio ? " on" : ""}`} title={audio ? t("Dengan suara", "With audio") : t("Tanpa suara", "Without audio")}>
          <Icon name="sound" />
          <input type="checkbox" name="audio" value="1" checked={audio} onChange={(e) => setAudio(e.target.checked)} aria-label={t("Dengan suara", "With audio")} />
        </label>
      )}
      </Fragment>
      <div className="chat-say">
        <TypingTextarea name="prompt" required minLength={3} maxLength={maxPrompt} rows={1} aria-label={m.source ? t("Instruksi", "Instructions") : t("Deskripsi", "Description")}
          placeholder={m.source ? t("Tulis perubahan yang diinginkan…", "Describe the changes you want…") : t("Tulis deskripsi gambar atau video…", "Describe an image or video…")} examples={examples} />
        <Submit disabled={disabled || noSource}><Icon name="arrowRight" /><span className="sl">{t("Buat", "Generate")}</span></Submit>
      </div>
    </form>
  );
}

// Selama ada job aktif: minta server memajukan job tiap beberapa detik, lalu muat ulang daftar.
export function MediaPoller({ projectId, active, poll }: { projectId: number; active: number; poll: (projectId: number) => Promise<{ active: number }> }) {
  const t = useT();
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
  return active > 0 ? <p className="muted gen-live" role="status"><span className="spin" aria-hidden="true" />{active}{t(" sedang diproses…", " in progress…")}</p> : null;
}

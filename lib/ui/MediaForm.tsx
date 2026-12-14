"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { Submit } from "./Submit";

export type MediaModelView = { key: string; label: string; kind: "image" | "video"; source: boolean; ratios: readonly string[] | null; durations: readonly number[] | null; audio: boolean; note: string };

// Form generate: kolom yang tampil mengikuti jenis yang dipilih. Server tetap memeriksa semuanya.
export function MediaForm({ action, projectId, models, images, maxPrompt, disabled }: {
  action: (fd: FormData) => void | Promise<void>; projectId: number; models: MediaModelView[]; images: { id: number; name: string }[]; maxPrompt: number; disabled?: boolean;
}) {
  const [key, setKey] = useState(models[0].key);
  const m = models.find((x) => x.key === key) ?? models[0];
  const noSource = m.source && images.length === 0;
  return (
    <form action={action} className="gen-form">
      <input type="hidden" name="project_id" value={projectId} />
      <label>Jenis hasil
        <select name="model" value={key} onChange={(e) => setKey(e.target.value)}>
          <optgroup label="Gambar">{models.filter((x) => x.kind === "image").map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</optgroup>
          <optgroup label="Video">{models.filter((x) => x.kind === "video").map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</optgroup>
        </select>
      </label>
      <p className="muted gen-note">{m.note}</p>
      {m.source && (
        <label>Gambar acuan dari Berkas proyek
          <select name="source_file_id" required defaultValue="">
            <option value="" disabled>{images.length ? "Pilih gambar" : "Belum ada gambar di Berkas proyek"}</option>
            {images.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
      )}
      <label>{m.source ? "Instruksi" : "Deskripsi"}
        <textarea name="prompt" required minLength={3} maxLength={maxPrompt} rows={4}
          placeholder={m.kind === "video" ? "Mis. kamera bergerak pelan memasuki kafe bergaya industrial saat senja, pengunjung duduk di dekat jendela" : m.source ? "Mis. ganti material dinding menjadi bata ekspos, pencahayaan sore" : "Mis. fasad kafe dua lantai bergaya industrial, kaca besar, tanaman rambat, cahaya senja"} />
      </label>
      <div className="gen-opts" key={m.key}>
        {m.ratios && (
          <label>Rasio
            <select name="ratio" defaultValue={m.ratios[0]}>{m.ratios.map((r) => <option key={r} value={r}>{r}</option>)}</select>
          </label>
        )}
        {m.durations && (
          <label>Durasi
            <select name="duration" defaultValue={m.durations[0]}>{m.durations.map((d) => <option key={d} value={d}>{d} detik</option>)}</select>
          </label>
        )}
        {m.audio && (
          <label className="gen-check"><input type="checkbox" name="audio" value="1" /> Dengan suara</label>
        )}
      </div>
      <div className="row">
        <Submit className="ai" disabled={disabled || noSource} pendingText="Mengirim ke penyedia"><Icon name="sparkle" />Generate</Submit>
        <span className="muted gen-note">Harga ditanyakan ke penyedia saat dikirim. Permintaan ditolak bila melewati sisa pagu.</span>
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
  return active > 0 ? <p className="muted gen-live" role="status"><span className="spin" aria-hidden="true" />{active} permintaan sedang berjalan. Halaman ini memperbarui diri; Anda boleh meninggalkannya dan kembali nanti.</p> : null;
}

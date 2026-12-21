"use client";

import { useState, type ReactNode } from "react";
import { BoardAttach } from "./BoardAttach";
import { Icon } from "./Icon";
import { IconSelect } from "./IconSelect";
import { Submit } from "./Submit";
import { TypingTextarea } from "./TypingTextarea";

const EXAMPLES = [
  "Kursi rotan minimalis dengan bantalan krem…",
  "Lampu gantung anyaman bambu, bentuk kubah…",
  "Meja makan kayu jati untuk enam orang…",
  "Pot tanaman beton bulat, tekstur kasar…",
];

/**
 * Baris bawah halaman Model 3D. Generate 3D dari teks, atau dari gambar: dipilih dari gambar proyek, atau
 * ditambah dari komputer (BoardAttach, diunggah begitu dipilih). Selama ada gambar, kolom teks dinonaktifkan
 * dan tidak ikut terkirim; lampiran dari komputer menggantikan pilihan gambar proyek. Tombol Unggah, Unduh, dan Hapus model ikut di
 * baris yang sama; `tail` berisi tombol dengan formAction sendiri, jadi tidak ada form bersarang.
 */
export function Model3dForm({ action, projectId, genOn, images, variants, disabled, maxPrompt, maxBytes, sent, hidden, projectSwitch, upload, tail }: {
  action: (fd: FormData) => void | Promise<void>; projectId: number; genOn: boolean; images: { id: number; name: string }[]; variants: readonly { value: string; label: string }[];
  disabled: boolean; maxPrompt: number; maxBytes: number; sent: number; hidden?: ReactNode; projectSwitch?: ReactNode; upload: ReactNode; tail: ReactNode;
}) {
  const [picked, setPicked] = useState("");
  const [att, setAtt] = useState<{ id: number | null; busy: boolean }>({ id: null, busy: false });
  const src = att.id || att.busy || picked;
  return (
    <form action={action} className="m3d-form">
      <input type="hidden" name="project_id" value={projectId} />
      {hidden}
      {genOn && (
        <TypingTextarea name="prompt" rows={2} required={!src} minLength={3} maxLength={maxPrompt} disabled={Boolean(src)}
          aria-label="Deskripsi objek 3D" placeholder={src ? "Dibuat dari gambar yang dipilih" : "Tulis objek 3D yang kamu mau…"} examples={src ? [] : EXAMPLES} />
      )}
      <div className="mbc-bar ic">
        {projectSwitch}
        {upload}
        {genOn && (
          <>
            {variants.length > 0 && <IconSelect name="variant" defaultValue={variants[0].value} icon="cube" label="Model" options={[...variants]} />}
            <BoardAttach projectId={projectId} maxBytes={maxBytes} sent={sent} icon="plus" label="Tambah gambar dari komputer"
              onState={(id, busy) => { setAtt({ id, busy }); if (id || busy) setPicked(""); }} />
            {!att.id && !att.busy && images.length > 0 && (
              <IconSelect name="source_file_id" defaultValue="" icon="photo" label="Pilih gambar proyek" onChange={setPicked}
                options={[{ value: "", label: "Dari teks" }, ...images.map((f) => ({ value: String(f.id), label: f.name }))]} />
            )}
          </>
        )}
        <span className="grow" />
        {tail}
        {genOn && <Submit className="small ai" disabled={disabled} pendingText="Mengirim…"><Icon name="sparkle" />Generate</Submit>}
      </div>
    </form>
  );
}

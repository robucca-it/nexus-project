"use client";

import { useState, type ReactNode } from "react";
import { BoardAttach } from "./BoardAttach";
import { Icon } from "./Icon";
import { IconSelect } from "./IconSelect";
import { Submit } from "./Submit";
import { TypingTextarea } from "./TypingTextarea";
import { useT } from "./Lang";
import { m } from "../i18n";

const EXAMPLES = [
  m("Kursi rotan minimalis dengan bantalan krem…", "Minimalist rattan chair with cream cushions…"),
  m("Lampu gantung anyaman bambu, bentuk kubah…", "Woven bamboo pendant lamp, dome shape…"),
  m("Meja makan kayu jati untuk enam orang…", "Teak dining table for six…"),
  m("Pot tanaman beton bulat, tekstur kasar…", "Round concrete planter, rough texture…"),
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
  const t = useT();
  const [picked, setPicked] = useState("");
  const [att, setAtt] = useState<{ id: number | null; busy: boolean }>({ id: null, busy: false });
  const src = att.id || att.busy || picked;
  return (
    <form action={action} className="m3d-form">
      <input type="hidden" name="project_id" value={projectId} />
      {hidden}
      {genOn && (
        <TypingTextarea name="prompt" rows={2} required={!src} minLength={3} maxLength={maxPrompt} disabled={Boolean(src)}
          aria-label={t("Deskripsi objek 3D", "3D object description")} placeholder={src ? t("Dibuat dari gambar yang dipilih", "Generated from the selected image") : t("Tulis objek 3D yang diinginkan…", "Describe the 3D object you want…")} examples={src ? [] : EXAMPLES} />
      )}
      <div className="mbc-bar ic">
        {projectSwitch}
        {upload}
        {genOn && (
          <>
            {variants.length > 0 && <IconSelect name="variant" defaultValue={variants[0].value} icon="cube" label="Model" options={[...variants]} />}
            <BoardAttach projectId={projectId} maxBytes={maxBytes} sent={sent} icon="plus" label={t("Tambah gambar dari komputer", "Add an image from your computer")}
              onState={(id, busy) => { setAtt({ id, busy }); if (id || busy) setPicked(""); }} />
            {!att.id && !att.busy && images.length > 0 && (
              <IconSelect name="source_file_id" defaultValue="" icon="photo" label={t("Pilih gambar proyek", "Select a project image")} onChange={setPicked}
                options={[{ value: "", label: t("Dari teks", "From text") }, ...images.map((f) => ({ value: String(f.id), label: f.name }))]} />
            )}
          </>
        )}
        <span className="grow" />
        {tail}
        {genOn && <Submit className="small ai" disabled={disabled} pendingText={t("Mengirim…", "Sending…")}><Icon name="sparkle" />{t("Buat", "Generate")}</Submit>}
      </div>
    </form>
  );
}

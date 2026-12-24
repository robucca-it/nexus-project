"use client";

import { useRef, useState, type ReactNode } from "react";
import { BoardAttach } from "./BoardAttach";
import { Icon } from "./Icon";
import { IconSelect } from "./IconSelect";
import { Submit } from "./Submit";
import { ToolMenu } from "./ToolMenu";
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
 * Kotak tulis Model 3D. Generate 3D dari teks, atau dari gambar: dipilih dari gambar proyek, atau
 * ditambah dari komputer (BoardAttach, diunggah begitu dipilih). Selama ada gambar, kolom teks dinonaktifkan
 * dan tidak ikut terkirim; lampiran dari komputer menggantikan pilihan gambar proyek.
 * Semua pilihan ada di satu tombol "+" (ToolMenu). Tombol asli FileUpload dan BoardAttach disembunyikan (.tm-src),
 * jadi progres unggahan dan lampiran tetap tampil di kotak tulis saat menu tertutup.
 */
export function Model3dForm({ action, projectId, genOn, images, variants, disabled, maxPrompt, maxBytes, sent, upload }: {
  action: (fd: FormData) => void | Promise<void>; projectId: number; genOn: boolean; images: { id: number; name: string }[]; variants: readonly { value: string; label: string }[];
  disabled: boolean; maxPrompt: number; maxBytes: number; sent: number; upload: ReactNode;
}) {
  const t = useT();
  const [picked, setPicked] = useState("");
  const [att, setAtt] = useState<{ id: number | null; busy: boolean }>({ id: null, busy: false });
  const src = att.id || att.busy || picked;
  const glb = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLDivElement>(null);
  const choose = (box: HTMLDivElement | null) => box?.querySelector<HTMLInputElement>("input[type=file]")?.click();
  return (
    <form action={action} className="chat-form bar">
      <input type="hidden" name="project_id" value={projectId} />
      {!genOn && upload}
      {genOn && (
        <>
          <ToolMenu label={t("Gambar, versi, dan unggah model", "Image, version, and model upload")} on={Boolean(picked)}>
            {(close) => (
              <>
                <button type="button" className="tm-row" onClick={() => { close(); choose(img.current); }}><Icon name="photo" /><span>{t("Tambah gambar", "Add image")}</span></button>
                {!att.id && !att.busy && images.length > 0 && (
                  <IconSelect row name="source_file_id" defaultValue="" icon="projects" label={t("Gambar proyek", "Project image")} onChange={setPicked}
                    options={[{ value: "", label: t("Tidak ada", "None") }, ...images.map((f) => ({ value: String(f.id), label: f.name }))]} />
                )}
                {variants.length > 0 && <IconSelect row name="variant" defaultValue={variants[0].value} icon="cube" label={t("Versi model", "Model version")} options={[...variants]} />}
                <button type="button" className="tm-row" onClick={() => { close(); choose(glb.current); }}><Icon name="upload" /><span>{t("Unggah model (.glb)", "Upload model (.glb)")}</span></button>
              </>
            )}
          </ToolMenu>
          <div className="tm-src" ref={glb}>{upload}</div>
          <div className="tm-src" ref={img}>
            <BoardAttach projectId={projectId} maxBytes={maxBytes} sent={sent} label={t("Tambah gambar", "Add image")}
              onState={(id, busy) => { setAtt({ id, busy }); if (id || busy) setPicked(""); }} />
          </div>
          <div className="chat-say">
            <TypingTextarea name="prompt" rows={1} required={!src} minLength={3} maxLength={maxPrompt} disabled={Boolean(src)}
              aria-label={t("Deskripsi objek 3D", "3D object description")} placeholder={src ? t("Dibuat dari gambar yang dipilih", "Generated from the selected image") : t("Tulis objek 3D yang diinginkan…", "Describe the 3D object you want…")} examples={src ? [] : EXAMPLES} />
            <Submit disabled={disabled}><Icon name="arrowRight" /><span className="sl">{t("Buat", "Generate")}</span></Submit>
          </div>
        </>
      )}
    </form>
  );
}

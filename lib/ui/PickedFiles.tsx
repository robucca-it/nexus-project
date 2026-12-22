import { Icon } from "./Icon";
import { useT } from "./Lang";

/** Daftar file yang sudah dipilih tetapi belum dikirim, dengan tombol lepas. */
export function PickedFiles({ files, disabled, onRemove }: { files: File[]; disabled: boolean; onRemove: (index: number) => void }) {
  const t = useT();
  return (
    <ul className="upl-list pick">
      {files.map((f, i) => (
        <li key={`${f.name}:${f.size}:${i}`}>
          <span className="upl-n" title={f.name}>{f.name}</span>
          <span className="muted num">{t.bytes(f.size)}</span>
          <button type="button" className="ib" aria-label={t(`Lepas file: ${f.name}`, `Remove file: ${f.name}`)} title={t("Lepas", "Remove")} disabled={disabled} onClick={() => onRemove(i)}><Icon name="close" /></button>
        </li>
      ))}
    </ul>
  );
}

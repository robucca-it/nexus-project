import { fmtBytes } from "../util";
import { Icon } from "./Icon";

/** Daftar file yang sudah dipilih tetapi belum dikirim, dengan tombol lepas. */
export function PickedFiles({ files, disabled, onRemove }: { files: File[]; disabled: boolean; onRemove: (index: number) => void }) {
  return (
    <ul className="upl-list pick">
      {files.map((f, i) => (
        <li key={`${f.name}:${f.size}:${i}`}>
          <span className="upl-n" title={f.name}>{f.name}</span>
          <span className="muted num">{fmtBytes(f.size)}</span>
          <button type="button" className="ib" aria-label={`Lepas file: ${f.name}`} title="Lepas" disabled={disabled} onClick={() => onRemove(i)}><Icon name="close" /></button>
        </li>
      ))}
    </ul>
  );
}

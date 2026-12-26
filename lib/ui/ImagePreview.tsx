"use client";

import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "./Icon";
import { useT } from "./Lang";
import { MarkEditor, type MarkTarget } from "./MarkEditor";
import { outsidePreview } from "./previewClick";
import { SvgDownload } from "./SvgDownload";

/**
 * Gambar berkas proyek (`id`) atau gambar lain dengan alamatnya sendiri (`src`, mis. gambar chat) yang dibuka sebagai pratinjau, bukan langsung terunduh.
 * /files/<id> mengarah ke URL bertanda tangan dengan Content-Disposition attachment, jadi membukanya
 * sebagai halaman memicu unduhan; <img> tetap menampilkannya. Unduhan hanya lewat tombol Unduh.
 */
export function ImagePreview({ alt, className, style, thumb, mark, svg, children, ...from }: {
  alt: string; className?: string; style?: CSSProperties; /** Versi kecil untuk di halaman; ukuran asli baru dimuat saat dibuka. */ thumb?: string; /** Tampilkan "Tandai bagian": ubah hanya area yang ditandai (berkas proyek saja). */ mark?: MarkTarget; /** Tampilkan "Unduh SVG" (berkas proyek saja). */ svg?: boolean; children?: ReactNode;
} & ({ id: number } | { src: string })) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  // Tetap menyala saat pratinjau ditutup, supaya tanda dan tulisan yang belum dikirim masih ada saat dibuka lagi.
  const [marking, setMarking] = useState(false);
  const src = "src" in from ? from.src : `/files/${from.id}`;
  return (
    <>
      <button type="button" className={`imgp ${className ?? ""}`} style={style} onClick={() => ref.current?.showModal()} aria-label={children ? undefined : t(`Lihat ${alt || "gambar"}`, `View ${alt || "image"}`)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- berkas privat lewat /files (redirect bertanda tangan); next/image tidak bisa mengambilnya */}
        {children ?? <img src={thumb ?? src} alt={alt} loading="lazy" />}
      </button>
      <dialog ref={ref} className="lb" aria-label={alt || t("Pratinjau gambar", "Image preview")} onClick={(e) => { if (!marking && outsidePreview(e)) ref.current?.close(); }}>
        {marking && mark && "id" in from ? (
          <MarkEditor src={src} alt={alt} fileId={from.id} target={mark} onCancel={() => setMarking(false)} onSent={() => { setMarking(false); ref.current?.close(); }} />
        ) : <>
        {/* eslint-disable-next-line @next/next/no-img-element -- sama seperti di atas */}
        <img src={src} alt={alt} loading="lazy" style={thumb ? { background: `url("${thumb}") center / contain no-repeat` } : undefined} />
        <div className={`lb-bar${mark && svg ? " four" : ""}`}>
          {mark && "id" in from && <button type="button" className="small" onClick={() => setMarking(true)}><Icon name="brush" />{t("Tandai bagian", "Mark an area")}</button>}
          <a className="btn small" href={src}>{t("Unduh", "Download")}</a>
          {svg && "id" in from && <SvgDownload fileId={from.id} />}
          <button type="button" className="ghost small" onClick={() => ref.current?.close()}>{t("Tutup", "Close")}</button>
        </div>
        </>}
      </dialog>
    </>
  );
}

"use client";

import { useRef, type CSSProperties, type ReactNode } from "react";
import { useT } from "./Lang";
import { outsidePreview } from "./previewClick";

/**
 * Gambar berkas proyek (`id`) atau gambar lain dengan alamatnya sendiri (`src`, mis. gambar chat) yang dibuka sebagai pratinjau, bukan langsung terunduh.
 * /files/<id> mengarah ke URL bertanda tangan dengan Content-Disposition attachment, jadi membukanya
 * sebagai halaman memicu unduhan; <img> tetap menampilkannya. Unduhan hanya lewat tombol Unduh.
 */
export function ImagePreview({ alt, className, style, thumb, children, ...from }: {
  alt: string; className?: string; style?: CSSProperties; /** Versi kecil untuk di halaman; ukuran asli baru dimuat saat dibuka. */ thumb?: string; children?: ReactNode;
} & ({ id: number } | { src: string })) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const src = "src" in from ? from.src : `/files/${from.id}`;
  return (
    <>
      <button type="button" className={`imgp ${className ?? ""}`} style={style} onClick={() => ref.current?.showModal()} aria-label={children ? undefined : t(`Lihat ${alt || "gambar"}`, `View ${alt || "image"}`)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- berkas privat lewat /files (redirect bertanda tangan); next/image tidak bisa mengambilnya */}
        {children ?? <img src={thumb ?? src} alt={alt} loading="lazy" />}
      </button>
      <dialog ref={ref} className="lb" aria-label={alt || t("Pratinjau gambar", "Image preview")} onClick={(e) => { if (outsidePreview(e)) ref.current?.close(); }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- sama seperti di atas */}
        <img src={src} alt={alt} loading="lazy" style={thumb ? { background: `url("${thumb}") center / contain no-repeat` } : undefined} />
        <div className="lb-bar">
          <a className="btn small" href={src}>{t("Unduh", "Download")}</a>
          <button type="button" className="ghost small" onClick={() => ref.current?.close()}>{t("Tutup", "Close")}</button>
        </div>
      </dialog>
    </>
  );
}

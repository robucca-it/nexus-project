"use client";

import { useRef, type ReactNode } from "react";
import { useT } from "./Lang";

/**
 * Gambar berkas proyek yang dibuka sebagai pratinjau, bukan langsung terunduh.
 * /files/<id> mengarah ke URL bertanda tangan dengan Content-Disposition attachment, jadi membukanya
 * sebagai halaman memicu unduhan; <img> tetap menampilkannya. Unduhan hanya lewat tombol Unduh.
 */
export function ImagePreview({ id, alt, className, children }: { id: number; alt: string; className?: string; children?: ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const src = `/files/${id}`;
  return (
    <>
      <button type="button" className={`imgp ${className ?? ""}`} onClick={() => ref.current?.showModal()} aria-label={children ? undefined : t(`Lihat ${alt || "gambar"}`, `View ${alt || "image"}`)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- berkas privat lewat /files (redirect bertanda tangan); next/image tidak bisa mengambilnya */}
        {children ?? <img src={src} alt={alt} loading="lazy" />}
      </button>
      <dialog ref={ref} className="lb" aria-label={alt || t("Pratinjau gambar", "Image preview")} onClick={(e) => { if (e.target === e.currentTarget) ref.current?.close(); }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- sama seperti di atas */}
        <img src={src} alt={alt} />
        <div className="lb-bar">
          <a className="btn small" href={src}>{t("Unduh", "Download")}</a>
          <button type="button" className="ghost small" onClick={() => ref.current?.close()}>{t("Tutup", "Close")}</button>
        </div>
      </dialog>
    </>
  );
}

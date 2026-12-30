import type { ReactNode } from "react";

/** Kerangka halaman klien untuk penampil WP Build (tur 360, model 3D): satu baris nama, sisanya penampil setinggi layar.
    Nama klien dan proyek sengaja tidak tampil (Hans 2026-12-30). */
export function ClientView({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="cv">
      <h1>{title}</h1>
      <div className="vc-stage">{children}</div>
    </div>
  );
}

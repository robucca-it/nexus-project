import type { ReactNode } from "react";
import { ParticleCanvas } from "./ParticleCanvas";

/**
 * Tanda tunggu selama gambar, video, atau model dibuat: bola partikel 3D tanpa bingkai, atau titik
 * halftone berkilau bila WebGL tidak tersedia. `children` = tombol di samping keterangan.
 */
export function GenLoading({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div className="gload">
      <div className="gload-orb"><ParticleCanvas shape="orb" className="orb3d" fallback={<i className="gload-dots" aria-hidden="true" />} /></div>
      <div className="gload-row"><span role="status">{label}</span>{children}</div>
    </div>
  );
}

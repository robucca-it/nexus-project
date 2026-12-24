import type { ReactNode } from "react";
import { loadingSize } from "./genSize";
import { ParticleCanvas } from "./ParticleCanvas";

/** Kotak tunggu selama gambar, video, atau model dibuat: bola partikel 3D, atau titik halftone berkilau bila WebGL tidak tersedia. */
export function GenLoading({ ratio, label, children }: { ratio?: string | null; label: string; children?: ReactNode }) {
  const s = loadingSize(ratio);
  return (
    <div className="gload" role="status" style={{ width: s.width, aspectRatio: s.aspectRatio }}>
      <ParticleCanvas shape="orb" className="orb3d" fallback={<i className="gload-dots" aria-hidden="true" />} />
      <span className="gload-t">{label}</span>
      {children && <div className="gload-act">{children}</div>}
    </div>
  );
}

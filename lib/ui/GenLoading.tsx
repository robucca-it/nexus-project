import type { ReactNode } from "react";
import { loadingSize } from "./genSize";

/** Kotak tunggu bergaya titik halftone berkilau, dipakai selama gambar/video dibuat. */
export function GenLoading({ ratio, label, children }: { ratio?: string | null; label: string; children?: ReactNode }) {
  const s = loadingSize(ratio);
  return (
    <div className="gload" role="status" style={{ width: s.width, aspectRatio: s.aspectRatio }}>
      <i className="gload-dots" aria-hidden="true" />
      <span className="gload-t">{label}</span>
      {children && <div className="gload-act">{children}</div>}
    </div>
  );
}

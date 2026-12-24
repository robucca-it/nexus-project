"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** Cincin partikel 3D bergerak, murni hiasan. `fallback` tampil bila WebGL tidak tersedia atau skrip gagal dimuat. */
export function ParticleRing({ fallback }: { fallback: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"loading" | "on" | "failed">("loading");

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let gone = false;
    let dispose: (() => void) | undefined;
    import("./particleRing3d")
      .then(({ mountParticleRing }) => {
        if (gone) return;
        dispose = mountParticleRing(el);
        setState("on");
      })
      .catch((e) => {
        if (gone) return;
        console.warn("[cincin 3D]", e);
        setState("failed");
      });
    return () => {
      gone = true;
      dispose?.();
    };
  }, []);

  if (state === "failed") return fallback;
  return (
    <div className="ring3d" aria-hidden="true">
      <canvas ref={canvas} className={state === "on" ? "on" : undefined} />
    </div>
  );
}

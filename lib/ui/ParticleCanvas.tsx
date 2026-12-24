"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

// Three.js dimuat hanya bila animasinya tampil.
const SHAPES = { ring: () => import("./particleRing3d"), orb: () => import("./particleOrb3d") };

/**
 * Kanvas partikel 3D yang bereaksi ke kursor dan sentuhan. `label` untuk pembaca layar; tanpa label
 * kanvasnya dianggap hiasan. `fallback` tampil bila WebGL tidak tersedia atau skrip gagal dimuat.
 */
export function ParticleCanvas({ shape, className, label, fallback }: { shape: keyof typeof SHAPES; className: string; label?: string; fallback: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"loading" | "on" | "failed">("loading");

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let gone = false;
    let dispose: (() => void) | undefined;
    const fail = (e: unknown) => {
      if (gone) return;
      console.warn("[partikel 3D]", e);
      setState("failed");
    };
    // Browser mencabut WebGL dari kanvas lama bila terlalu banyak yang terbuka atau GPU bermasalah.
    const onLost = () => fail("konteks WebGL hilang");
    el.addEventListener("webglcontextlost", onLost);
    SHAPES[shape]()
      .then(({ mount }) => {
        if (gone) return;
        dispose = mount(el);
        setState("on");
      })
      .catch(fail);
    return () => {
      gone = true;
      el.removeEventListener("webglcontextlost", onLost);
      dispose?.();
    };
  }, [shape]);

  if (state === "failed") return fallback;
  return (
    <div className={className}>
      <canvas ref={canvas} className={state === "on" ? "on" : undefined} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })} />
    </div>
  );
}

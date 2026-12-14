"use client";

import { useEffect, useRef } from "react";

// Kanvas 3D dekoratif untuk halaman login. Three.js dimuat dinamis setelah halaman tampil,
// jadi form bisa langsung dipakai. Tanpa WebGL, gradien CSS di belakang kanvas tetap tampil.
export function LoginScene() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let dispose: (() => void) | undefined;
    let cancelled = false;
    const isDark = () => {
      const t = document.documentElement.dataset.theme;
      return t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    };
    import("./loginScene3d")
      .then(({ mountLoginScene }) => {
        if (cancelled) return;
        dispose = mountLoginScene(canvas, {
          reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          isDark,
        });
        canvas.dataset.ready = "1";
      })
      .catch(() => {
        // WebGL tidak tersedia atau gagal dimuat: biarkan latar gradien.
      });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, []);
  return <canvas ref={ref} className="auth-canvas" aria-hidden="true" />;
}

"use client";

import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "./Icon";

/**
 * Cincin partikel 3D yang mengisi area halaman fitur yang masih kosong dan bereaksi ke kursor.
 * `title` dan `text` dibacakan pembaca layar; keduanya baru tampil, bersama `icon`, bila WebGL
 * tidak tersedia atau skrip gagal dimuat. Induknya harus flex kolom.
 */
export function ParticleRing({ icon, title, text }: { icon: IconName; title: string; text: string }) {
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

  if (state === "failed") {
    return (
      <div className="empty room-empty">
        <Icon name={icon} />
        <b>{title}</b>
        <span className="muted">{text}</span>
      </div>
    );
  }
  return (
    <div className="ring3d">
      <canvas ref={canvas} className={state === "on" ? "on" : undefined} role="img" aria-label={`${title}. ${text}`} />
    </div>
  );
}

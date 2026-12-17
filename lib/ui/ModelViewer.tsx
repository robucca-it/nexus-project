"use client";

import { useEffect, useRef, useState } from "react";
import { fmtBytes } from "@/lib/util";
import type { ModelHandle } from "./modelScene3d";

type Phase = { at: "idle" } | { at: "loading"; pct: number | null } | { at: "ready" } | { at: "error"; message: string };

// Penampil satu model GLB. `auto` = langsung memuat; model besar menunggu tombol supaya kuota
// dan memori HP tidak habis tanpa diminta. Ganti model dengan mengganti `key` komponen ini.
export function ModelViewer({ src, name, bytes, auto }: { src: string; name: string; bytes: number; auto: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const handle = useRef<ModelHandle | null>(null);
  const [started, setStarted] = useState(auto);
  const [phase, setPhase] = useState<Phase>(auto ? { at: "loading", pct: null } : { at: "idle" });

  useEffect(() => {
    if (!started || !canvas.current) return;
    let gone = false;
    const el = canvas.current;
    import("./modelScene3d")
      .then(({ mountModel }) => {
        if (gone) return;
        handle.current = mountModel(el, src, {
          onProgress: (loaded, total) => setPhase({ at: "loading", pct: total > 0 ? Math.min(99, Math.floor((loaded / total) * 100)) : bytes > 0 ? Math.min(99, Math.floor((loaded / bytes) * 100)) : null }),
          onReady: () => setPhase({ at: "ready" }),
          onError: (message) => setPhase({ at: "error", message }),
        });
      })
      .catch(() => { if (!gone) setPhase({ at: "error", message: "Model 3D gagal dimuat. Cek koneksi lalu refresh." }); });
    return () => {
      gone = true;
      handle.current?.dispose();
      handle.current = null;
    };
  }, [started, src, bytes]);

  return (
    <div className="m3d">
      <div className="m3d-stage">
        <canvas ref={canvas} aria-label={`Model 3D: ${name}`} role="img" />
        {phase.at !== "ready" && (
          <div className="m3d-over" role="status">
            {phase.at === "idle" && (
              <>
                <p>Ukuran model {fmtBytes(bytes)}.</p>
                <button type="button" className="small" onClick={() => { setPhase({ at: "loading", pct: null }); setStarted(true); }}>Buka model</button>
              </>
            )}
            {phase.at === "loading" && <p>Lagi dimuat{phase.pct !== null ? ` ${phase.pct}%` : ""}…</p>}
            {phase.at === "error" && <p className="m3d-err">{phase.message}</p>}
          </div>
        )}
      </div>
      {phase.at === "ready" && (
        <div className="m3d-bar">
          <span className="muted">Seret untuk memutar, scroll untuk zoom.</span>
          <button type="button" className="small ghost" onClick={() => handle.current?.reset()}>Reset</button>
        </div>
      )}
    </div>
  );
}

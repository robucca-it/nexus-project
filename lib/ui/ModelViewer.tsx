"use client";

import { useEffect, useRef, useState } from "react";
import { fmtBytes } from "@/lib/util";
import { Icon } from "./Icon";
import type { ModelHandle, Move } from "./modelScene3d";

const PAD: { move: Move; label: string; cls: string }[] = [
  { move: "fwd", label: "Maju", cls: "up" },
  { move: "left", label: "Geser kiri", cls: "left" },
  { move: "back", label: "Mundur", cls: "down" },
  { move: "right", label: "Geser kanan", cls: "right" },
];

type Phase = { at: "idle" } | { at: "loading"; pct: number | null } | { at: "ready" } | { at: "error"; message: string };

// Penampil satu model GLB. `auto` = langsung memuat; model besar menunggu tombol supaya kuota
// dan memori HP tidak habis tanpa diminta. Ganti model dengan mengganti `key` komponen ini.
export function ModelViewer({ src, name, bytes, auto }: { src: string; name: string; bytes: number; auto: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const handle = useRef<ModelHandle | null>(null);
  const [started, setStarted] = useState(auto);
  const [phase, setPhase] = useState<Phase>(auto ? { at: "loading", pct: null } : { at: "idle" });
  const [walking, setWalking] = useState(false);
  const toggleWalk = () => {
    handle.current?.walk(!walking);
    setWalking(!walking);
  };
  // Tombol arah untuk layar sentuh: ditahan = jalan, dilepas = berhenti.
  const hold = (move: Move) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => { e.currentTarget.setPointerCapture(e.pointerId); handle.current?.press(move, true); },
    onPointerUp: () => handle.current?.press(move, false),
    onPointerCancel: () => handle.current?.press(move, false),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });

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
        <canvas ref={canvas} aria-label={`Model 3D: ${name}`} role="img" tabIndex={0} />
        {walking && (
          <div className="m3d-pad" role="group" aria-label="Arah jalan">
            {PAD.map((b) => (
              <button key={b.move} type="button" className={`m3d-key ${b.cls}`} aria-label={b.label} {...hold(b.move)}>
                <Icon name="chevron" />
              </button>
            ))}
          </div>
        )}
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
          {walking ? (
            <span className="muted">
              <span className="hint-key">Seret untuk menoleh. WASD atau panah untuk jalan, Shift untuk lari.</span>
              <span className="hint-touch">Seret untuk menoleh, tahan panah untuk jalan.</span>
            </span>
          ) : (
            <span className="muted">Seret untuk memutar, scroll untuk zoom.</span>
          )}
          <span className="m3d-acts">
            <button type="button" className="small ghost" aria-pressed={walking} onClick={toggleWalk}>{walking ? "Mode putar" : "Mode jalan"}</button>
            <button type="button" className="small ghost" onClick={() => handle.current?.reset()}>Reset</button>
          </span>
        </div>
      )}
    </div>
  );
}

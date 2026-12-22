"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import type { ModelHandle, Move } from "./modelScene3d";
import { useT } from "./Lang";
import { m } from "../i18n";

const PAD: { move: Move; label: string; cls: string }[] = [
  { move: "fwd", label: m("Maju", "Forward"), cls: "up" },
  { move: "left", label: m("Geser kiri", "Strafe left"), cls: "left" },
  { move: "back", label: m("Mundur", "Backward"), cls: "down" },
  { move: "right", label: m("Geser kanan", "Strafe right"), cls: "right" },
];

type Phase = { at: "idle" } | { at: "loading"; pct: number | null } | { at: "ready" } | { at: "error"; message: string };

// Penampil satu model GLB. `auto` = langsung memuat; model besar menunggu tombol supaya kuota
// dan memori HP tidak habis tanpa diminta. Ganti model dengan mengganti `key` komponen ini.
export function ModelViewer({ src, name, bytes, auto }: { src: string; name: string; bytes: number; auto: boolean }) {
  const t = useT();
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
      .catch(() => { if (!gone) setPhase({ at: "error", message: m("Model 3D gagal dimuat. Periksa koneksi, lalu muat ulang halaman.", "The 3D model could not be loaded. Check your connection and reload the page.") }); });
    return () => {
      gone = true;
      handle.current?.dispose();
      handle.current = null;
    };
  }, [started, src, bytes]);

  return (
    <div className="m3d">
      <div className="m3d-stage">
        <canvas ref={canvas} aria-label={t(`Model 3D: ${name}`, `3D model: ${name}`)} role="img" tabIndex={0} />
        {walking && (
          <div className="m3d-pad" role="group" aria-label={t("Arah jalan", "Walk controls")}>
            {PAD.map((b) => (
              <button key={b.move} type="button" className={`m3d-key ${b.cls}`} aria-label={t(b.label)} {...hold(b.move)}>
                <Icon name="chevron" />
              </button>
            ))}
          </div>
        )}
        {phase.at !== "ready" && (
          <div className="m3d-over" role="status">
            {phase.at === "idle" && (
              <>
                <p>{t("Ukuran model ", "Model size ")}{t.bytes(bytes)}.</p>
                <button type="button" className="small" onClick={() => { setPhase({ at: "loading", pct: null }); setStarted(true); }}>{t("Buka model", "Open model")}</button>
              </>
            )}
            {phase.at === "loading" && <p>{t("Memuat", "Loading")}{phase.pct !== null ? ` ${phase.pct}%` : ""}…</p>}
            {phase.at === "error" && <p className="m3d-err">{t(phase.message)}</p>}
          </div>
        )}
      </div>
      {phase.at === "ready" && (
        <div className="m3d-bar">
          {walking ? (
            <span className="muted">
              <span className="hint-key">{t("Seret untuk melihat sekitar. Gunakan WASD atau tombol panah untuk berjalan, Shift untuk berlari.", "Drag to look around. Use WASD or the arrow keys to walk, Shift to run.")}</span>
              <span className="hint-touch">{t("Seret untuk melihat sekitar, tahan panah untuk berjalan.", "Drag to look around, hold an arrow to walk.")}</span>
            </span>
          ) : (
            <span className="muted">{t("Seret untuk memutar, gulir untuk memperbesar.", "Drag to rotate, scroll to zoom.")}</span>
          )}
          <span className="m3d-acts">
            <button type="button" className="small ghost" aria-pressed={walking} onClick={toggleWalk}>{walking ? t("Mode putar", "Orbit mode") : t("Mode berjalan", "Walk mode")}</button>
            <button type="button" className="small ghost" onClick={() => handle.current?.reset()}>{t("Atur ulang", "Reset")}</button>
          </span>
        </div>
      )}
    </div>
  );
}

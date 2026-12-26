"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "./Icon";
import type { ModelHandle, TourState, View } from "./modelScene3d";
import { useT } from "./Lang";
import { m } from "../i18n";

const VIEW_BTNS: { view: View; icon: IconName; label: string }[] = [
  { view: "third", icon: "walker", label: m("Orang ketiga", "Third person") },
  { view: "first", icon: "eye", label: m("Orang pertama", "First person") },
  { view: "top", icon: "plan", label: m("Tampak atas", "Top view") },
];
const PROMPTS = {
  open: m("Buka pintu", "Open door"),
  close: m("Tutup pintu", "Close door"),
  sit: m("Duduk", "Sit"),
  stand: m("Berdiri", "Stand up"),
};
const STICK_REACH = 38; // piksel dari tengah tuas sampai dorongan penuh

type Phase = { at: "idle" } | { at: "loading"; pct: number | null } | { at: "ready" } | { at: "error"; message: string };
type TourPhase = "off" | "starting" | "on";

// Tuas jalan untuk layar sentuh: geser untuk berjalan, dorong penuh untuk berlari.
function Stick({ label, onMove }: { label: string; onMove(x: number, y: number): void }) {
  const knob = useRef<HTMLSpanElement>(null);
  const id = useRef<number | null>(null);
  const put = (x: number, y: number) => {
    if (knob.current) knob.current.style.transform = `translate(${x * STICK_REACH}px, ${y * STICK_REACH}px)`;
    onMove(x, -y);
  };
  const track = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    let x = (e.clientX - (r.left + r.width / 2)) / STICK_REACH, y = (e.clientY - (r.top + r.height / 2)) / STICK_REACH;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    put(x, y);
  };
  const end = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== id.current) return;
    id.current = null;
    put(0, 0);
  };
  return (
    <div className="m3d-stick" role="group" aria-label={label}
      onPointerDown={(e) => { if (id.current !== null) return; id.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); track(e); }}
      onPointerMove={(e) => { if (e.pointerId === id.current) track(e); }}
      onPointerUp={end} onPointerCancel={end} onContextMenu={(e) => e.preventDefault()}>
      <span ref={knob} />
    </div>
  );
}

// Penampil satu model GLB. `auto` = langsung memuat; model besar menunggu tombol supaya kuota
// dan memori HP tidak habis tanpa diminta. Ganti model dengan mengganti `key` komponen ini.
export function ModelViewer({ src, name, bytes, auto }: { src: string; name: string; bytes: number; auto: boolean }) {
  const t = useT();
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const handle = useRef<ModelHandle | null>(null);
  const [started, setStarted] = useState(auto);
  const [phase, setPhase] = useState<Phase>(auto ? { at: "loading", pct: null } : { at: "idle" });
  const [tour, setTour] = useState<TourPhase>("off");
  const [state, setState] = useState<TourState>({ view: "third", prompt: null, collide: true, doors: 0 });
  const [canFull, setCanFull] = useState(false);

  const focus = () => canvas.current?.focus({ preventScroll: true });
  const enter = async () => {
    if (!handle.current || tour !== "off") return;
    setTour("starting");
    try {
      await handle.current.tour(true);
      setTour("on");
    } catch {
      setTour("off"); // gagal menyiapkan tur: tombol tidak boleh macet di "Menyiapkan tur"
    }
  };
  const leave = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    void handle.current?.tour(false);
    setTour("off");
  }, []);
  const full = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.current?.requestFullscreen();
    focus();
  };

  useEffect(() => {
    if (!started || !canvas.current) return;
    let gone = false;
    const el = canvas.current;
    // iPhone tidak punya layar penuh untuk elemen biasa: tombolnya hanya muncul bila didukung.
    queueMicrotask(() => { if (!gone) setCanFull(typeof stage.current?.requestFullscreen === "function"); });
    import("./modelScene3d")
      .then(({ mountModel }) => {
        if (gone) return;
        handle.current = mountModel(el, src, {
          onProgress: (loaded, total) => setPhase({ at: "loading", pct: total > 0 ? Math.min(99, Math.floor((loaded / total) * 100)) : bytes > 0 ? Math.min(99, Math.floor((loaded / bytes) * 100)) : null }),
          onReady: () => setPhase({ at: "ready" }),
          onError: (message) => setPhase({ at: "error", message }),
          onTour: setState,
        });
      })
      .catch(() => { if (!gone) setPhase({ at: "error", message: m("Model 3D gagal dimuat. Periksa koneksi, lalu muat ulang halaman.", "The 3D model could not be loaded. Check your connection and reload the page.") }); });
    return () => {
      gone = true;
      handle.current?.dispose();
      handle.current = null;
    };
  }, [started, src, bytes]);

  const on = tour === "on";
  return (
    <div className="m3d">
      <div className="m3d-stage" ref={stage}>
        <canvas ref={canvas} aria-label={t(`Model 3D: ${name}`, `3D model: ${name}`)} role="img" tabIndex={0} />
        {tour === "starting" && <p className="m3d-wait" role="status">{t("Menyiapkan tur…", "Preparing the tour…")}</p>}
        {on && (
          <>
            <div className="m3d-hud">
              <div className="m3d-views" role="group" aria-label={t("Sudut pandang", "Camera view")}>
                {VIEW_BTNS.map((b) => (
                  <button key={b.view} type="button" aria-label={t(b.label)} title={t(b.label)} aria-pressed={state.view === b.view} onClick={() => { handle.current?.view(b.view); focus(); }}>
                    <Icon name={b.icon} />
                  </button>
                ))}
              </div>
              <div className="m3d-views">
                {canFull && <button type="button" aria-label={t("Layar penuh", "Full screen")} title={t("Layar penuh", "Full screen")} onClick={full}><Icon name="expand" /></button>}
                <button type="button" aria-label={t("Keluar tur", "Exit tour")} title={t("Keluar tur", "Exit tour")} onClick={leave}><Icon name="close" /></button>
              </div>
            </div>
            {state.prompt && (
              <button type="button" className="m3d-prompt" onClick={() => { handle.current?.act(); focus(); }}>
                <kbd>E</kbd>{t(PROMPTS[state.prompt])}
              </button>
            )}
            <Stick label={t("Tuas jalan", "Walk stick")} onMove={(x, y) => handle.current?.stick(x, y)} />
            <button type="button" className="m3d-jump" aria-label={t("Lompat", "Jump")} onClick={() => handle.current?.jump()} onContextMenu={(e) => e.preventDefault()}><Icon name="jump" /></button>
          </>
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
          {on ? (
            <span className="muted">
              <span className="hint-key">{t("WASD untuk berjalan, Shift berlari, Spasi melompat, E membuka pintu atau duduk, V mengganti pandangan. Klik dua kali lantai untuk pindah ke sana.", "WASD to walk, Shift to run, Space to jump, E to open a door or sit, V to change the view. Double-click the floor to move there.")}</span>
              <span className="hint-touch">{t("Geser tuas untuk berjalan (dorong penuh untuk berlari), seret layar untuk menoleh, ketuk dua kali lantai untuk pindah ke sana.", "Slide the stick to walk (push fully to run), drag the screen to look around, double-tap the floor to move there.")}</span>
              {!state.collide && <> {t("Model ini terlalu besar untuk tabrakan dinding, jadi avatar dapat menembusnya.", "This model is too large for wall collision, so the avatar can pass through walls.")}</>}
              {state.collide && state.doors === 0 && <> {t("Pintu dapat dibuka bila komponennya bernama Pintu atau Door.", "Doors open when their component is named Pintu or Door.")}</>}
            </span>
          ) : (
            <span className="muted">{t("Seret untuk memutar, gulir untuk memperbesar.", "Drag to rotate, scroll to zoom.")}</span>
          )}
          <span className="m3d-acts">
            {on
              ? <button type="button" className="small ghost" onClick={leave}>{t("Keluar tur", "Exit tour")}</button>
              : <button type="button" className="small" disabled={tour === "starting"} onClick={() => void enter()}><Icon name="walker" />{t("Tur 3D", "3D tour")}</button>}
            <button type="button" className="small ghost" onClick={() => { handle.current?.reset(); if (on) focus(); }}>{on ? t("Ke titik awal", "Back to start") : t("Atur ulang", "Reset")}</button>
          </span>
        </div>
      )}
    </div>
  );
}

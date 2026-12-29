"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { layoutView, legendOf, marked, originInk, type Camera, type Info, type Layout, type Measure, type Origin, type Shape, type SketchSpec } from "../sketchLayout";
import { Icon } from "./Icon";
import { useT } from "./Lang";
import { outsidePreview } from "./previewClick";

export type SketchCard = { id: number; spec: SketchSpec };

const MAX_ZOOM = 12;
const HOME: Camera = { z: 1, x: 0, y: 0 };

let pen: CanvasRenderingContext2D | null = null;
const measurer = (el: Element): Measure => {
  const family = getComputedStyle(el).fontFamily;
  return (text, size) => {
    pen ??= document.createElement("canvas").getContext("2d");
    if (!pen) return text.length * size * 0.58;
    pen.font = `500 ${size}px ${family}`;
    return pen.measureText(text).width;
  };
};

// Gambar 2D buatan Sora (lib/sketch.ts) di kanvas yang bisa digeser dan diperbesar; mengetuk angka menampilkan asalnya.
export function SketchCards({ cards }: { cards: SketchCard[] }) {
  return <div className="act-cards">{cards.map((c) => <Sketch key={c.id} card={c} />)}</div>;
}

function Sketch({ card }: { card: SketchCard }) {
  const t = useT();
  const full = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState(0);
  const [open, setOpen] = useState(false);
  const { spec } = card;
  const body = (big: boolean) => <Board spec={spec} view={view} setView={setView} big={big} />;
  return (
    <div id={`g${card.id}`} className="act-card sk">
      <div className="act-h"><Icon name="ruler" /><b>{spec.judul}</b></div>
      {body(false)}
      {spec.catatan.length > 0 && (
        <ul className="sk-notes">
          {spec.catatan.map((c, i) => <li key={i} className={`sk-i-${originInk(c.asal)}`}>{marked(c.teks, c.asal)} <span className="muted">{c.sumber}</span></li>)}
        </ul>
      )}
      <div className="act-btns">
        <button type="button" className="small" onClick={() => { setOpen(true); full.current?.showModal(); }}><Icon name="expand" />{t("Layar penuh", "Full screen")}</button>
        <a className="btn ghost small" href={`/asisten/gambar/${card.id}`} download><Icon name="download" />{t("Unduh PNG", "Download PNG")}</a>
      </div>
      <dialog ref={full} className="sk-full" aria-label={spec.judul} onClose={() => setOpen(false)} onClick={(e) => { if (outsidePreview(e)) full.current?.close(); }}>
        {open && (
          <div className="sk-sheet">
            <div className="act-h"><b>{spec.judul}</b><button type="button" className="ghost small" onClick={() => full.current?.close()}>{t("Tutup", "Close")}</button></div>
            {body(true)}
          </div>
        )}
      </dialog>
    </div>
  );
}

function Board({ spec, view, setView, big }: { spec: SketchSpec; view: number; setView: (n: number) => void; big: boolean }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const area = useArea(box, big);
  const [cam, setCam] = useState<Camera>(HOME);
  const [info, setInfo] = useState<Info | null>(null);
  const v = spec.tampak[view];
  const plan = useMemo(() => area && layoutView(v, { width: area.w, maxHeight: area.h, size: area.w < 480 ? 11 : 13, measure: area.measure, lang: t.lang, camera: cam }), [v, area, cam, t.lang]);
  const g = legendOf({ ...spec, tampak: [v] });
  const go = (n: number) => { setView(n); setCam(HOME); setInfo(null); };

  /** Perbesar terhadap titik (px, py) supaya bagian yang ditunjuk tetap di tempatnya. */
  const zoom = (by: number, px?: number, py?: number, dx = 0, dy = 0) => {
    if (!plan) return;
    const cx = px ?? plan.width / 2, cy = py ?? plan.height / 2;
    setCam((c) => {
      const z = Math.min(MAX_ZOOM, Math.max(1, c.z * by)), r = z / c.z;
      return hold({ z, x: cx - (cx - c.x) * r + dx, y: cy - (cy - c.y) * r + dy }, plan);
    });
  };
  const drag = usePointers(box, plan, zoom);

  // Roda dengan Ctrl/Cmd (termasuk cubitan trackpad) memperbesar; roda biasa tetap menggulir percakapan.
  const zoomRef = useRef(zoom);
  useEffect(() => { zoomRef.current = zoom; });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && !big) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomRef.current(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [big]);

  const ORIGIN: Record<Origin, string> = { data: t("Dari sumber", "From source"), hitungan: t("Hitungan", "Calculated"), dugaan: t("Dugaan, perlu dipastikan", "Assumption, to be confirmed") };
  return (
    <div className="sk-board">
      <div className="sk-top">
        {spec.tampak.length > 1 ? (
          <div className="sk-tabs" role="group" aria-label={t("Pilih gambar", "Choose a view")}>
            {spec.tampak.map((x, i) => <button key={i} type="button" className="small" aria-pressed={i === view} onClick={() => go(i)}>{x.nama}</button>)}
          </div>
        ) : <span className="sk-name">{v.nama}</span>}
        <div className="sk-zoom">
          <button type="button" className="ghost" onClick={() => zoom(1.6)} aria-label={t("Perbesar", "Zoom in")} disabled={cam.z >= MAX_ZOOM}><Icon name="plus" /></button>
          <button type="button" className="ghost" onClick={() => zoom(1 / 1.6)} aria-label={t("Perkecil", "Zoom out")} disabled={cam.z <= 1}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M5 12h14" /></svg></button>
        </div>
      </div>
      <div ref={box} className={`sk-canvas${cam.z > 1 ? " in" : ""}`} style={{ height: plan?.height ?? (big ? undefined : 200) }} {...drag}>
        {plan && <Paper plan={plan} label={`${spec.judul}, ${v.nama}`} picked={info} onPick={setInfo} />}
      </div>
      {plan && plan.more.length > 0 && <ol className="sk-more">{plan.more.map((x) => <li key={x.n} className={`sk-i-${x.ink}`}>{x.text}</li>)}</ol>}
      <p className="sk-info" aria-live="polite">
        {info ? <><b className={`sk-i-${originInk(info.asal)}`}>{info.label}</b> <span className="muted">{ORIGIN[info.asal]}: {info.sumber}</span></> : <span className="muted">{t("Ketuk angka untuk melihat asalnya.", "Tap a number to see its source.")}</span>}
      </p>
      {(g.calc || g.guess || g.usulan || g.masalah) && (
        <div className="sk-key">
          {g.calc && <span className="sk-i-calc">= {t("hitungan", "calculated")}</span>}
          {g.guess && <span className="sk-i-guess">? {t("dugaan", "assumption")}</span>}
          {g.usulan && <span className="sk-i-usulan"><i />{t("usulan", "proposed")}</span>}
          {g.masalah && <span className="sk-i-masalah"><i />{t("bermasalah", "problem")}</span>}
        </div>
      )}
    </div>
  );
}

function Paper({ plan, label, picked, onPick }: { plan: Layout; label: string; picked: Info | null; onPick: (i: Info) => void }) {
  const id = useId().replace(/[^\w-]/g, "");
  return (
    <svg width={plan.width} height={plan.height} role="group" aria-label={label}>
      <defs>
        {(["biasa", "redup", "usulan", "masalah"] as const).map((k) => (
          <pattern key={k} id={`${id}${k}`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V7" className={`sk-s-${k}`} strokeWidth="1.1" strokeOpacity=".6" /></pattern>
        ))}
      </defs>
      {plan.shapes.map((s, i) => <Mark key={i} s={s} hatch={id} on={picked !== null && s.k !== "path" && sameInfo(s.info, picked)} onPick={onPick} />)}
    </svg>
  );
}
const sameInfo = (a: Info | null | undefined, b: Info) => !!a && a.label === b.label && a.sumber === b.sumber && a.asal === b.asal;

function Mark({ s, hatch, on, onPick }: { s: Shape; hatch: string; on: boolean; onPick: (i: Info) => void }) {
  if (s.k === "path")
    return <path d={s.d} className={`sk-s-${s.ink}${s.fill === "padat" ? ` sk-f-${s.ink}` : ""}`} fill={s.fill === "arsir" ? `url(#${hatch}${s.ink})` : s.fill === "padat" ? undefined : "none"} strokeWidth={s.w} strokeDasharray={s.dash ? "6 4" : undefined} strokeOpacity={s.soft ? 0.5 : undefined} strokeLinejoin="round" />;
  const info: Info | null = s.info ?? null;
  const press = info ? {
    role: "button", tabIndex: 0, "aria-label": info.label, "aria-pressed": on, onClick: () => onPick(info),
    onKeyDown: (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(info); } },
  } : {};
  const cls = `sk-t-${s.ink}${info ? " sk-hit" : ""}${on ? " on" : ""}`;
  if (s.k === "dot")
    return <g className={cls} transform={`translate(${s.x} ${s.y})`} {...press}><circle r="9" className="sk-dot" /><text className="sk-n" textAnchor="middle" dy=".35em" fontSize="11">{s.n}</text></g>;
  return <g className={cls} transform={`translate(${s.x} ${s.y})${s.rot ? ` rotate(${s.rot})` : ""}`} {...press}><rect className="sk-under" x={-s.w / 2 - 3} y={-s.size * 0.62} width={s.w + 6} height={s.size * 1.24} /><text textAnchor="middle" dy=".35em" fontSize={s.size}>{s.text}</text></g>;
}

/** Gambar tidak boleh terseret sampai hilang dari kanvas. */
function hold(c: Camera, p: { width: number; height: number }): Camera {
  if (c.z <= 1.001) return HOME;
  return { z: c.z, x: Math.min(0, Math.max(p.width * (1 - c.z), c.x)), y: Math.min(0, Math.max(p.height * (1 - c.z), c.y)) };
}

function useArea(box: RefObject<HTMLDivElement | null>, big: boolean) {
  const [area, setArea] = useState<{ w: number; h: number; measure: Measure } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => {
      const w = Math.floor(el.clientWidth);
      if (!w) return;
      const h = big ? Math.max(200, window.innerHeight - 230) : w < 480 ? 320 : 420;
      setArea((a) => (a && a.w === w && a.h === h ? a : { w, h, measure: measurer(el) }));
    };
    const ro = new ResizeObserver(read);
    ro.observe(el);
    window.addEventListener("resize", read);
    return () => { ro.disconnect(); window.removeEventListener("resize", read); };
  }, [box, big]);
  return area;
}

type Zoom = (by: number, px?: number, py?: number, dx?: number, dy?: number) => void;
/** Geser dengan satu jari atau mouse (setelah diperbesar), cubit dengan dua jari. */
function usePointers(box: RefObject<HTMLDivElement | null>, plan: Layout | null, zoom: Zoom) {
  const at = useRef(new Map<number, { x: number; y: number }>());
  const pos = (e: PointerEvent) => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const mid = (p: { x: number; y: number }[]) => ({ x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2, d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) });
  const end = (e: PointerEvent) => { at.current.delete(e.pointerId); };
  return {
    onPointerDown: (e: PointerEvent) => { if (plan) at.current.set(e.pointerId, pos(e)); },
    onPointerMove: (e: PointerEvent) => {
      const old = at.current.get(e.pointerId);
      if (!old) return;
      if (e.pointerType === "mouse" && e.buttons === 0) return end(e);
      const now = pos(e);
      const two = at.current.size === 2 ? mid([...at.current.values()]) : null;
      // Baru ditangkap setelah benar-benar bergerak, supaya ketukan pada angka tetap sampai ke angkanya.
      if (!two && !box.current!.hasPointerCapture(e.pointerId)) {
        if (Math.hypot(now.x - old.x, now.y - old.y) < 4) return;
        box.current!.setPointerCapture(e.pointerId);
      }
      at.current.set(e.pointerId, now);
      if (two) {
        const m = mid([...at.current.values()]);
        zoom(two.d > 0 ? m.d / two.d : 1, two.x, two.y, m.x - two.x, m.y - two.y);
      } else zoom(1, undefined, undefined, now.x - old.x, now.y - old.y);
    },
    onPointerUp: end, onPointerCancel: end, onPointerLeave: (e: PointerEvent) => { if (!box.current?.hasPointerCapture(e.pointerId)) end(e); },
  };
}

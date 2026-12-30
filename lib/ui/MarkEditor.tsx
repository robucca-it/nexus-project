"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { isLoop, MARK_SCALE, MAX_POINTS, MAX_STROKES, strokePath, type MarkStroke } from "../markShape";
import { Icon } from "./Icon";
import { useT } from "./Lang";
import { Toast } from "./Toast";

export type MarkTarget = {
  projectId: number;
  /** Hasilnya masuk Moodboard. */
  board?: boolean;
  action: (p: { projectId: number; fileId: number; text: string; mark: string; board: boolean }) => Promise<{ ok: true } | { ok: false; error: string }>;
};

const PAINT = "#ff2d92";
/** Jarak antartitik terkecil (dari MARK_SCALE), supaya goresan panjang tidak menghabiskan batas titik. */
const STEP = 30;

/**
 * Menandai bagian gambar dengan kursor atau jari, lalu menulis perubahannya. Tanda disimpan sebagai goresan
 * (lib/markShape.ts); server yang memastikan bagian di luar tanda tidak berubah (lib/markImage.ts).
 */
export function MarkEditor({ src, alt, fileId, target, onCancel, onSent }: { src: string; alt: string; fileId: number; target: MarkTarget; onCancel: () => void; onSent: () => void }) {
  const t = useT();
  const router = useRouter();
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [strokes, setStrokes] = useState<MarkStroke[]>([]);
  const [live, setLive] = useState<MarkStroke | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [brush, setBrush] = useState(700);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Goresan berjalan dibaca dari ref: beberapa pointermove bisa datang sebelum render berikutnya.
  const drawing = useRef<{ id: number; p: number[] } | null>(null);
  const used = strokes.reduce((n, s) => n + s.p.length / 2, 0);

  function at(e: { clientX: number; clientY: number }, el: Element): [number, number] {
    const b = el.getBoundingClientRect();
    const part = (v: number) => Math.min(MARK_SCALE, Math.max(0, Math.round(v * MARK_SCALE)));
    return [part((e.clientX - b.left) / b.width), part((e.clientY - b.top) / b.height)];
  }
  function down(e: React.PointerEvent<SVGSVGElement>) {
    if (!e.isPrimary || e.button !== 0 || pending || strokes.length >= MAX_STROKES || used >= MAX_POINTS) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = at(e, e.currentTarget);
    drawing.current = { id: e.pointerId, p };
    setCursor({ x: p[0], y: p[1] });
    setLive({ w: brush, p });
    setError(null);
  }
  function move(e: React.PointerEvent<SVGSVGElement>) {
    const [x, y] = at(e, e.currentTarget);
    setCursor({ x, y });
    const d = drawing.current;
    if (!d || d.id !== e.pointerId) return;
    const more = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const c of more.length ? more : [e.nativeEvent]) {
      const [cx, cy] = at(c, e.currentTarget);
      if (used + d.p.length / 2 < MAX_POINTS && Math.hypot(cx - d.p[d.p.length - 2], cy - d.p[d.p.length - 1]) >= STEP) d.p = [...d.p, cx, cy];
    }
    setLive({ w: brush, p: d.p });
  }
  function up(e: React.PointerEvent<SVGSVGElement>) {
    const d = drawing.current;
    if (!d || d.id !== e.pointerId || !size) return;
    drawing.current = null;
    setLive(null);
    if (e.pointerType !== "mouse") setCursor(null);
    const px = d.p.map((v, i) => (v * (i % 2 ? size.h : size.w)) / MARK_SCALE);
    const loop = isLoop(px, (brush * Math.min(size.w, size.h)) / MARK_SCALE);
    setStrokes((s) => [...s, { w: brush, ...(loop ? { fill: true as const } : {}), p: d.p }]);
  }
  function send() {
    setError(null);
    start(async () => {
      let r;
      try {
        r = await target.action({ projectId: target.projectId, fileId, text, mark: JSON.stringify(strokes), board: target.board === true });
      } catch {
        r = { ok: false as const, error: t("Permintaan gagal dikirim. Periksa koneksi Anda, lalu coba lagi.", "The request could not be sent. Check your connection, then try again.") };
      }
      if (!r.ok) return setError(t(r.error));
      onSent();
      router.refresh();
    });
  }

  const shown = live ? [...strokes, live] : strokes;
  const ready = strokes.length > 0 && text.trim().length >= 3;
  return (
    <div className="mk" style={{ "--ar": size ? size.w / size.h : 1 } as React.CSSProperties}>
      <div className="mk-stage">
        {/* eslint-disable-next-line @next/next/no-img-element -- berkas privat lewat /files, sama seperti ImagePreview */}
        <img src={src} alt={alt} draggable={false} ref={(el) => { if (el?.complete && el.naturalWidth && !size) setSize({ w: el.naturalWidth, h: el.naturalHeight }); }}
          onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
        {size && (
          <svg viewBox={`0 0 ${size.w} ${size.h}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
            onPointerLeave={() => { if (!drawing.current) setCursor(null); }} aria-label={t("Area penanda", "Marking area")}>
            <g opacity={0.5} stroke={PAINT} strokeLinecap="round" strokeLinejoin="round">
              {shown.map((s, i) => { const { d, w } = strokePath(s, size.w, size.h); return <path key={i} d={d} strokeWidth={w} fill={s.fill ? PAINT : "none"} />; })}
            </g>
            {cursor && (
              <g fill="none" pointerEvents="none">
                {[["#000", 3.5], ["#fff", 1.5]].map(([c, w]) => (
                  <circle key={c} cx={(cursor.x * size.w) / MARK_SCALE} cy={(cursor.y * size.h) / MARK_SCALE} r={(brush * Math.min(size.w, size.h)) / MARK_SCALE / 2} stroke={c as string} strokeWidth={w} vectorEffect="non-scaling-stroke" />
                ))}
              </g>
            )}
          </svg>
        )}
        {size && shown.length === 0 && <p className="mk-hint">{t("Sapukan atau lingkari bagian yang ingin diubah", "Brush over or circle the part to change")}</p>}
      </div>
      <div className="mk-tools">
        <input type="range" min={100} max={2500} step={50} value={brush} onChange={(e) => setBrush(Number(e.target.value))} aria-label={t("Ukuran kuas", "Brush size")} title={t("Ukuran kuas", "Brush size")} />
        <button type="button" onClick={() => setStrokes((s) => s.slice(0, -1))} disabled={pending || strokes.length === 0} aria-label={t("Urungkan tanda terakhir", "Undo last mark")} title={t("Urungkan", "Undo")}><Icon name="undo" /></button>
        <button type="button" onClick={() => setStrokes([])} disabled={pending || strokes.length === 0} aria-label={t("Hapus semua tanda", "Clear all marks")} title={t("Hapus semua tanda", "Clear all marks")}><Icon name="trash" /></button>
        <button type="button" onClick={onCancel} disabled={pending} aria-label={t("Batal menandai", "Cancel marking")} title={t("Batal", "Cancel")}><Icon name="close" /></button>
      </div>
      {error && <Toast onClose={() => setError(null)}>{error}</Toast>}
      <form className="mk-say" onSubmit={(e) => { e.preventDefault(); if (ready && !pending) send(); }}>
        <textarea rows={1} value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} disabled={pending}
          aria-label={t("Perubahan untuk bagian yang ditandai", "Change for the marked area")} placeholder={t("Tulis perubahannya…", "Write the change…")} />
        <button type="submit" disabled={!ready || pending}>{pending ? t("Mengirim…", "Sending…") : t("Ubah", "Change")}</button>
      </form>
    </div>
  );
}

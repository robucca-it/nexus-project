"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SlideView, type SlideData } from "./SlideView";

// Mode tayang: satu slide per layar, pindah dengan tombol, papan ketik, atau klik saat layar penuh.
// Saat dicetak, semua slide tampil, satu per halaman (aturan @media print di globals.css).
export function DeckPlayer({ slides, footer }: { slides: SlideData[]; footer: string }) {
  const stage = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const [canFull, setCanFull] = useState(false);
  const last = slides.length - 1;
  const go = useCallback((n: number) => setAt(Math.max(0, Math.min(last, n))), [last]);
  const step = useCallback((d: number) => setAt((v) => Math.max(0, Math.min(last, v + d))), [last]);

  useEffect(() => {
    // iPhone tidak punya layar penuh untuk elemen biasa: tombolnya hanya muncul bila didukung.
    queueMicrotask(() => setCanFull(typeof stage.current?.requestFullscreen === "function"));
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.altKey || e.ctrlKey || e.metaKey || (t && /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t.tagName))) return;
      if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") step(1);
      else if (e.key === "ArrowLeft" || e.key === "PageUp") step(-1);
      else if (e.key === "Home") go(0);
      else if (e.key === "End") go(last);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [go, step, last]);

  const full = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void stage.current?.requestFullscreen(); };

  return (
    <div className="deck">
      <div className="deck-bar noprint">
        <button type="button" className="small ghost" onClick={() => step(-1)} disabled={at === 0}>Sebelumnya</button>
        <span className="num" aria-live="polite">Slide {at + 1} dari {slides.length}</span>
        <button type="button" className="small ghost" onClick={() => step(1)} disabled={at === last}>Berikutnya</button>
        <span className="deck-gap" />
        {canFull && <button type="button" className="small ghost" onClick={full}>Layar penuh</button>}
        <button type="button" className="small" onClick={() => window.print()}>Cetak atau simpan PDF</button>
      </div>
      {/* Klik pada slide hanya berarti "berikutnya" saat layar penuh, supaya teks tetap bisa diseleksi di halaman biasa. */}
      <div className="deck-stage" ref={stage} onClick={() => { if (document.fullscreenElement) step(1); }}>
        {slides.map((s, i) => <SlideView key={s.id} slide={s} index={i + 1} total={slides.length} footer={footer} hidden={i !== at} />)}
      </div>
      <p className="muted deck-note noprint">Tombol panah atau spasi untuk pindah slide. Untuk PDF, pilih simpan sebagai PDF di dialog cetak.</p>
    </div>
  );
}

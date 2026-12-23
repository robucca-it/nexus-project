"use client";

import { useEffect, useRef, type RefObject } from "react";
import { Icon } from "./Icon";
import { useT } from "./Lang";

/**
 * Geser untuk menutup <dialog>: "y" ke bawah (lembar bawah), "x" ke kanan (sidebar). Panel mengikuti jari;
 * dilepas setelah cukup jauh atau cukup cepat = tutup, selain itu kembali. Animasi tutupnya transisi CSS.
 */
export function useDragClose(ref: RefObject<HTMLDialogElement | null>, axis: "x" | "y") {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let from: { x: number; y: number; at: number } | null = null;
    let moved = 0;
    let dragging = false;
    let swallow = false;

    const release = (close: boolean) => {
      from = null;
      if (!dragging) return;
      dragging = false;
      el.style.transition = "";
      el.style.transform = "";
      if (close) el.close();
    };
    const down = (e: PointerEvent) => {
      swallow = false;
      const list = axis === "y" ? (e.target as Element).closest(".sheet-in") : null;
      if (!e.isPrimary || e.pointerType === "mouse" || (list && list.scrollTop > 0)) return;
      from = { x: e.clientX, y: e.clientY, at: e.timeStamp };
      moved = 0;
    };
    const move = (e: PointerEvent) => {
      if (!from || !e.isPrimary) return;
      const dx = e.clientX - from.x, dy = e.clientY - from.y;
      const [main, cross] = axis === "y" ? [dy, dx] : [dx, dy];
      if (!dragging) {
        if (Math.hypot(dx, dy) < 8) return;
        if (main <= Math.abs(cross)) { from = null; return; } // gulir biasa atau arah sebaliknya
        dragging = true;
        el.setPointerCapture(e.pointerId);
        el.style.transition = "none";
      }
      moved = Math.max(0, main);
      el.style.transform = axis === "y" ? `translateY(${moved}px)` : `translateX(${moved}px)`;
    };
    const up = (e: PointerEvent) => {
      if (!from || !e.isPrimary) return;
      swallow = dragging;
      const size = axis === "y" ? el.clientHeight : el.clientWidth;
      release(moved > size * 0.35 || (moved > 24 && moved / Math.max(1, e.timeStamp - from.at) > 0.5));
    };
    const cancel = () => release(false);
    // Klik yang menyusul geseran bukan sentuhan pada menu.
    const click = (e: MouseEvent) => {
      if (!swallow) return;
      swallow = false;
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("click", click, true);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
      el.removeEventListener("click", click, true);
    };
  }, [ref, axis]);
}

/** Lembar bawah untuk HP: tombol pembuka + <dialog> yang naik dari bawah. Tutup: geser ke bawah, sentuh latar, Esc/kembali, atau pilih menu. */
export function Sheet({ title, trigger, label, className, children }: { title: string; trigger: React.ReactNode; label: string; className: string; children: React.ReactNode }) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  useDragClose(dialog, "y");
  return (
    <>
      <button type="button" className={className} aria-label={label} aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>{trigger}</button>
      <dialog ref={dialog} className="sheet" aria-label={title}
        onClick={(e) => { if (e.target === e.currentTarget || (e.target as Element).closest("a")) dialog.current?.close(); }}>
        <div className="sheet-in">
          <i className="sheet-grab" aria-hidden="true" />
          <div className="sheet-h">
            <h2>{title}</h2>
            <button type="button" className="ib" aria-label={t("Tutup", "Close")} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  );
}

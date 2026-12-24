"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent, type TouchEvent } from "react";

const HOLD = 450; // ms, sama dengan tahan-sentuh bawaan HP
const SLOP = 10; // px; lebih dari ini berarti menggulir

/** `split` = garis pemisah sebelum pilihan ini. */
export type MsgAction = { label: string; run: () => void; split?: boolean };

/**
 * Menu satu pesan, seperti WhatsApp: muncul di atas bubble, rata dengan sisi kanannya. Lapisan setinggi layar di
 * belakangnya menutup menu saat ditekan. Dibuka dengan sentuhan: fokus tidak dipindah, supaya papan ketik tidak menutup.
 * `emoji` = baris reaksi di atas pilihan (`mine` = reaksi yang sedang terpasang). `start` = rata dengan sisi kiri bubble.
 */
export function MsgMenu({ anchor, touch, start, label, actions, emoji, onClose }: {
  anchor: HTMLElement; touch: boolean; start?: boolean; label: string; actions: MsgAction[]; onClose: () => void;
  emoji?: { list: readonly string[]; mine: string | null; pick: (e: string) => void };
}) {
  const layer = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = menu.current!;
    layer.current!.showPopover(); // lapisan teratas browser: tidak terpotong kartu dan tidak terpengaruh filter kacanya
    const place = () => {
      const a = (anchor.querySelector(".body") ?? anchor).getBoundingClientRect(), v = window.visualViewport;
      const top = v?.offsetTop ?? 0, bottom = top + (v?.height ?? innerHeight);
      const { offsetWidth: w, offsetHeight: h } = el;
      const above = a.top + (touch ? -6 : 6) - h; // mouse: sedikit menimpa bubble; sentuhan: teksnya tetap terbaca
      const y = above >= top + 8 ? above : Math.max(top + 8, Math.min(a.top + 30, bottom - h - 8));
      el.style.left = `${Math.max(8, Math.min(start ? a.left + w : a.right + 10, document.documentElement.clientWidth - 8) - w)}px`;
      el.style.top = `${y}px`;
      el.style.transformOrigin = above >= top + 8 ? `${start ? 0 : 100}% 100%` : `${start ? 0 : 100}% 0`;
    };
    place();
    if (!touch) el.querySelector("button")?.focus({ preventScroll: true });
    // Pesan baru atau papan ketik menggeser daftar pesan: menu ikut bubble-nya.
    addEventListener("scroll", place, true);
    addEventListener("resize", place);
    return () => { removeEventListener("scroll", place, true); removeEventListener("resize", place); };
  }, [anchor, touch, start]);

  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      onClose();
      anchor.querySelector<HTMLElement>(".msg-more")?.focus({ preventScroll: true });
    } else if (["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft"].includes(e.key)) {
      e.preventDefault();
      const all = [...menu.current!.querySelectorAll("button")];
      const at = all.indexOf(document.activeElement as HTMLButtonElement);
      all[(at + (e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1) + all.length) % all.length].focus();
    }
  };

  return (
    <div ref={layer} popover="manual" className="mmenu-l" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} onContextMenu={(e) => { e.preventDefault(); onClose(); }}>
      <div ref={menu} className="mmenu" role="menu" aria-label={label} onKeyDown={keys}>
        {emoji && (
          <div className="emo">
            {emoji.list.map((e) => <button key={e} type="button" role="menuitemradio" aria-checked={emoji.mine === e} onClick={() => { onClose(); emoji.pick(e); }}>{e}</button>)}
          </div>
        )}
        {emoji && actions.length > 0 && <hr />}
        {actions.map((a) => (
          <Fragment key={a.label}>
            {a.split && <hr />}
            <button type="button" role="menuitem" onClick={() => { onClose(); a.run(); }}>{a.label}</button>
          </Fragment>
        ))}
      </div>
    </div>
  );
}

/** Tahan-sentuh pada pesan yang punya menu. Pasang hasilnya di pembungkus daftar pesan; mouse memakai tombol kecil di bubble. */
export function useHold(onHold: (msg: HTMLElement) => void) {
  const s = useRef<{ timer?: ReturnType<typeof setTimeout>; x: number; y: number; touch: boolean; held: boolean }>({ x: 0, y: 0, touch: false, held: false });
  const stop = () => clearTimeout(s.current.timer);
  useEffect(() => { const c = s.current; return () => clearTimeout(c.timer); }, []);
  return {
    onPointerDown: (e: PointerEvent) => {
      stop();
      const msg = (e.target as Element).closest<HTMLElement>(".msg:has(.msg-more)");
      Object.assign(s.current, { x: e.clientX, y: e.clientY, touch: e.pointerType !== "mouse", held: false });
      if (!msg || !e.isPrimary || !s.current.touch) return;
      s.current.timer = setTimeout(() => { s.current.held = true; onHold(msg); }, HOLD);
    },
    onPointerMove: (e: PointerEvent) => { if (Math.hypot(e.clientX - s.current.x, e.clientY - s.current.y) > SLOP) stop(); },
    onPointerUp: stop,
    onPointerCancel: stop, // browser mulai menggulir
    // Melepas jari setelah menahan bukan ketukan: tanpa ini klik susulannya menutup menu lagi dan memindah fokus.
    onTouchEnd: (e: TouchEvent) => { if (s.current.held) e.preventDefault(); },
    // Menu tahan-sentuh bawaan Android; klik kanan mouse tetap seperti biasa.
    onContextMenu: (e: MouseEvent) => { if (s.current.touch && (e.target as Element).closest(".msg:has(.msg-more)")) e.preventDefault(); },
  };
}

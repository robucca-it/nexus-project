"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon";

/**
 * Satu tombol "+" di kotak tulis yang membuka daftar pilihan di atasnya. Isinya tetap terpasang saat tertutup
 * (hanya disembunyikan), jadi nilai pilihan di dalamnya selalu ikut terkirim bersama form.
 * `on` = ada pilihan aktif yang memengaruhi hasil: tombol ditandai.
 */
export function ToolMenu({ label, on, children }: { label: string; on?: boolean; children: (close: () => void) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      box.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("focusin", away); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div className="tmenu" ref={box}>
      <button type="button" className={`icsel tm-b${on ? " on" : ""}`} aria-label={label} title={label} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}><Icon name="plus" /></button>
      <div className="tm-l" id={id} hidden={!open}>{children(() => setOpen(false))}</div>
    </div>
  );
}

"use client";

import { useRef } from "react";
import { Icon } from "./Icon";
import { useT } from "./Lang";
import { plural } from "../i18n";
import { useDragClose } from "./Sheet";

// Sidebar untuk HP: tombol di kanan atas (dekat ibu jari) membuka panel kanan berisi menu lengkap (isi sama dengan sidebar desktop).
export function MobileSidebar({ badge, children }: { badge?: number; children: React.ReactNode }) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  useDragClose(dialog, "x");
  return (
    <>
      <button type="button" className="burger m-only" aria-label={badge ? t(`Buka menu, ${badge} usulan menunggu persetujuan`, `Open menu, ${badge} ${plural(badge, "suggestion")} pending approval`) : t("Buka menu", "Open menu")} aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <Icon name="menu" />
        {!!badge && <i className="burger-n" aria-hidden="true" />}
      </button>
      {/* Tutup saat latar disentuh (target = dialog itu sendiri) atau saat sebuah menu dipilih. */}
      <dialog ref={dialog} className="mside" aria-label="Menu"
        onClick={(e) => { if (e.target === e.currentTarget || (e.target as Element).closest("a")) dialog.current?.close(); }}>
        <div className="mside-b">
          <button type="button" className="ib mside-x" aria-label={t("Tutup menu", "Close menu")} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
          {children}
        </div>
      </dialog>
    </>
  );
}

"use client";

import { useRef } from "react";
import { usePathname } from "next/navigation";
import { Icon } from "./Icon";

// Tombol "Menu" di tab bar HP + lembar bawah berisi semua menu yang tidak muat di tab bar.
// `tabs` = alamat yang sudah punya tab; di luar itu tombol Menu yang ditandai aktif.
export function MenuSheet({ tabs, badge, children }: { tabs: string[]; badge?: number; children: React.ReactNode }) {
  const path = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const inTabs = tabs.some((h) => (h === "/" ? path === "/" : path === h || path.startsWith(`${h}/`)));
  return (
    <>
      <button type="button" className="tab" data-on={!inTabs || undefined} aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <Icon name="menu" />
        <span className="lbl">Menu</span>
        {!!badge && <span className="badge" aria-label={`${badge} usulan menunggu`}>{badge > 99 ? "99+" : badge}</span>}
      </button>
      {/* Tutup saat latar disentuh (target = dialog itu sendiri) atau saat sebuah menu dipilih. */}
      <dialog ref={dialog} className="msheet" aria-label="Menu"
        onClick={(e) => { if (e.target === e.currentTarget || (e.target as Element).closest("a")) dialog.current?.close(); }}>
        <div className="msheet-b">
          <div className="msheet-h">
            <b>Menu</b>
            <button type="button" className="ib" aria-label="Tutup menu" onClick={() => dialog.current?.close()}><Icon name="close" /></button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  );
}

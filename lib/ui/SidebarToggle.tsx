"use client";

import { useSyncExternalStore } from "react";
import { SIDEBAR_KEY as KEY } from "./initScript";
import { useT } from "./Lang";
const EVT = "narta-sidebar";

const isMini = () => document.documentElement.dataset.side === "mini";

function subscribe(cb: () => void) {
  window.addEventListener(EVT, cb);
  return () => window.removeEventListener(EVT, cb);
}

// Tombol ciutkan/lebarkan sidebar desktop. Pilihan disimpan di localStorage dan
// diterapkan sebelum halaman tampil (initScript) supaya tidak berkedip.
export function SidebarToggle() {
  const t = useT();
  const mini = useSyncExternalStore(subscribe, isMini, () => false);
  const toggle = () => {
    const next = !mini;
    if (next) document.documentElement.dataset.side = "mini";
    else delete document.documentElement.dataset.side;
    try {
      localStorage.setItem(KEY, next ? "mini" : "full");
    } catch {}
    window.dispatchEvent(new Event(EVT));
  };
  const label = mini ? t("Buka bilah sisi", "Expand sidebar") : t("Ciutkan bilah sisi", "Collapse sidebar");
  return (
    <button type="button" className="ib side-tg" onClick={toggle} aria-label={label} title={label} aria-expanded={!mini}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="M9 4v16" />
        {mini ? <path d="m13.5 10 2 2-2 2" /> : <path d="m15.5 10-2 2 2 2" />}
      </svg>
    </button>
  );
}

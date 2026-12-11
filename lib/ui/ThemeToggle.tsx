"use client";

import { useSyncExternalStore } from "react";

const KEY = "narta-theme";
const MQ = "(prefers-color-scheme: dark)";

function isDark() {
  const t = document.documentElement.dataset.theme;
  return t ? t === "dark" : window.matchMedia(MQ).matches;
}

function subscribe(cb: () => void) {
  const mq = window.matchMedia(MQ);
  mq.addEventListener("change", cb);
  window.addEventListener(KEY, cb);
  return () => {
    mq.removeEventListener("change", cb);
    window.removeEventListener(KEY, cb);
  };
}

// Tombol mode terang/gelap. Default ikut sistem; pilihan disimpan di localStorage.
export function ThemeToggle() {
  const dark = useSyncExternalStore(subscribe, isDark, () => false);
  const toggle = () => {
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(KEY, next);
    } catch {}
    window.dispatchEvent(new Event(KEY));
  };
  return (
    <button type="button" className="ib" onClick={toggle} aria-label={dark ? "Ganti ke mode terang" : "Ganti ke mode gelap"} title={dark ? "Mode terang" : "Mode gelap"}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {dark ? (
          <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" /></>
        ) : (
          <path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a7 7 0 0 0 10.7 10.7z" />
        )}
      </svg>
    </button>
  );
}

// Dipasang di <head> agar tema tersimpan diterapkan sebelum halaman tampil (tanpa kedip).
export const themeInitScript = `try{var t=localStorage.getItem("${KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

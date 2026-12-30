"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { useT } from "./Lang";

const OK_MS = 5000;

/** Susun semua pop-up yang terbuka ke bawah supaya tidak saling menutupi. */
function stack() {
  let y = 0;
  for (const el of document.querySelectorAll<HTMLElement>(".toast:popover-open")) {
    el.style.setProperty("--y", `${y}px`);
    y += el.offsetHeight + 8;
  }
}

/**
 * Notifikasi kecil di atas layar. Pesan berhasil hilang sendiri, pesan gagal tetap sampai ditutup.
 * Dirender di tempat pemanggilnya (popover, jadi selalu paling atas): di dalam <dialog> tombol tutupnya tetap bisa ditekan.
 * `on`: ganti nilainya untuk memunculkan lagi pesan yang sama.
 */
export function Toast({ kind = "err", on, onClose, children }: { kind?: "ok" | "err"; on?: unknown; onClose?: () => void; children: React.ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [shut, setShut] = useState(false);
  const [hold, setHold] = useState(false);
  const [seen, setSeen] = useState(on);
  if (seen !== on) { setSeen(on); setShut(false); }

  useEffect(() => {
    if (shut) return;
    // Setelah efek induk: dialog yang baru dibuka harus lebih dulu masuk lapisan teratas.
    const id = setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      if (el.matches(":popover-open")) el.hidePopover();
      el.showPopover();
      stack();
    });
    return () => { clearTimeout(id); setTimeout(stack); };
  }, [shut, on]);
  useEffect(() => {
    if (shut || hold || kind !== "ok") return;
    const id = setTimeout(() => setShut(true), OK_MS);
    return () => clearTimeout(id);
  }, [shut, hold, kind, on]);

  if (shut) return null;
  return (
    <div ref={ref} popover="manual" className={`toast ${kind}`} role={kind === "err" ? "alert" : "status"}
      onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)}
      onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
      <Icon name={kind === "ok" ? "check" : "alert"} />
      <span>{children}</span>
      <button type="button" className="ib" aria-label={t("Tutup", "Close")} title={t("Tutup", "Close")} onClick={() => { setShut(true); onClose?.(); }}><Icon name="close" /></button>
    </div>
  );
}

/**
 * Hasil aksi dari alamat halaman (?ok= atau ?err=). `n` berbeda tiap render server, jadi aksi yang sama dua kali
 * tetap memunculkan pesan. Setelah tampil, pesannya dilepas dari alamat supaya tidak muncul lagi saat dimuat ulang.
 */
export function FlashToast({ n, err, ok }: { n: string; err: string | null; ok: string | null }) {
  const [msg, setMsg] = useState<{ n: string; err: string | null; ok: string | null } | null>(null);
  useEffect(() => {
    const url = new URL(location.href);
    if ((!err && !ok) || (!url.searchParams.has("err") && !url.searchParams.has("ok"))) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- alamat hanya bisa dibaca di browser
    setMsg({ n, err, ok });
    url.searchParams.delete("err");
    url.searchParams.delete("ok");
    history.replaceState(null, "", url);
  }, [n, err, ok]);
  if (!msg) return null;
  return (
    <>
      {msg.err && <Toast on={msg.n}>{msg.err}</Toast>}
      {msg.ok && <Toast kind="ok" on={msg.n}>{msg.ok}</Toast>}
    </>
  );
}

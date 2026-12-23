"use client";

import { useState } from "react";

/** Baris tugas di halaman proyek. Di HP hanya judul dan ringkasannya yang tampil; isiannya terbuka saat baris disentuh.
    Di desktop semua isian selalu terlihat. */
export function TaskRow({ done, title, meta, label, children }: {
  done: boolean; title: React.ReactNode; meta: React.ReactNode; label: string; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`trow${done ? " done" : ""}${open ? " open" : ""}`}>
      <span className="tt">
        <span className="tn">{title}</span>
        <span className="t-meta m-only">{meta}</span>
        <button type="button" className="t-open m-only" aria-expanded={open} aria-label={label} onClick={() => setOpen(!open)} />
      </span>
      {children}
    </div>
  );
}

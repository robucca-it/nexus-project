"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Icon } from "./Icon";
import { useT } from "./Lang";

/** Menu titik tiga di kartu proyek. "Hapus" hanya membuka bagian konfirmasi di halaman proyek, tidak langsung menghapus. */
export function CardMenu({ id, title, mayDelete }: { id: number; title: string; mayDelete: boolean }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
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
    <div className="cmenu" ref={box}>
      <button type="button" className="ib" aria-label={t(`Menu proyek ${title}`, `Project menu: ${title}`)} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="more" /></button>
      {open && (
        <div className="cmenu-l">
          <Link href={`/projects/${id}?buka=ubah#ubah`}><Icon name="edit" />{t("Ubah", "Edit")}</Link>
          {mayDelete && <Link className="del" href={`/projects/${id}?buka=hapus#hapus`}><Icon name="trash" />{t("Hapus", "Delete")}</Link>}
        </div>
      )}
    </div>
  );
}

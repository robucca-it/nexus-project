"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { useT } from "./Lang";

/** Ada isian yang belum disimpan? `data-saved` untuk isian yang nilainya diatur React, sisanya nilai bawaan form. */
function unsaved(d: HTMLDialogElement): boolean {
  if (d.querySelector(".upl-list.pick")) return true; // visual sudah dipilih, belum terunggah
  return [...d.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-guard] :is(input:not([type=hidden], [type=file]), textarea)")]
    .some((x) => x.value !== (x.dataset.saved ?? x.defaultValue).replace(/\r\n/g, "\n"));
}

/**
 * Jendela yang isinya ditentukan alamat halaman (mis. ?open=12), jadi tetap terbuka setelah server action dan bisa ditautkan.
 * Menutupnya pindah ke `closeHref`. Perubahan yang belum disimpan ditanyakan dulu.
 */
export function RouteDialog({ title, closeHref, children }: { title: React.ReactNode; closeHref: string; children: React.ReactNode }) {
  const t = useT();
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  const ask = () => {
    const d = ref.current;
    if (!d || d.querySelector("[aria-busy=true]")) return; // sedang menyimpan atau menulis
    if (unsaved(d) && !window.confirm(t("Perubahan belum disimpan. Tutup tanpa menyimpan?", "You have unsaved changes. Close without saving?"))) return;
    d.close();
  };
  return (
    <dialog ref={ref} className="rdlg" aria-labelledby="rdlg-h"
      onClose={(e) => { if (e.target === e.currentTarget) router.replace(closeHref, { scroll: false }); }}
      // Esc ditangani di sini, bukan lewat "cancel": Chrome tetap menutup paksa pada Esc kedua, dan pada Esc pertama di kolom tanggal atau jam.
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing || (e.target as Element).closest("dialog") !== e.currentTarget) return;
        e.preventDefault();
        if (!e.repeat) ask();
      }}
      onCancel={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); ask(); }} // pemilih file juga mengirim "cancel"
      onPointerDown={(e) => { if (e.target === e.currentTarget) ask(); }}>
      <div className="rdlg-in">
        <header><h2 id="rdlg-h">{title}</h2><button type="button" className="ib" aria-label={t("Tutup", "Close")} title={t("Tutup", "Close")} onClick={ask}><Icon name="close" /></button></header>
        {children}
      </div>
    </dialog>
  );
}

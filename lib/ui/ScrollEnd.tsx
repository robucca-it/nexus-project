"use client";

import { useEffect, useRef } from "react";

/**
 * Gulir wadah induknya ke bawah saat tampil dan tiap `n` berubah (isi baru), seperti aplikasi chat.
 * Gambar yang selesai dimuat belakangan menambah tinggi isi: tetap menempel di bawah, kecuali
 * orang sudah menggulir ke atas untuk membaca. Bila alamat punya #id yang ada di dalam wadah
 * (mis. tautan /generate#g12 dari Asisten), elemen itu yang ditampilkan.
 */
export function ScrollEnd({ n }: { n: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const box = ref.current?.parentElement;
    if (!box) return;
    const target = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
    const anchored = target !== null && box.contains(target);
    let stick = !anchored;
    const end = () => { if (stick) box.scrollTop = box.scrollHeight; };
    if (anchored) target.scrollIntoView({ block: "center" });
    const onScroll = () => { stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 40; };
    end();
    box.addEventListener("scroll", onScroll, { passive: true });
    box.addEventListener("load", end, true);
    return () => { box.removeEventListener("scroll", onScroll); box.removeEventListener("load", end, true); };
  }, [n]);
  return <span ref={ref} aria-hidden="true" />;
}

"use client";

import { useEffect, useRef, type TextareaHTMLAttributes } from "react";
import { autoGrow } from "./autoGrow";
import { useT } from "./Lang";

const TYPE_MS = 45;
const ERASE_MS = 18;
const HOLD_MS = 1800;

/**
 * Textarea yang placeholder-nya "mengetik" contoh prompt satu per satu, lalu menghapusnya dan lanjut
 * ke contoh berikutnya. Berhenti selama kotak berisi teks; tanpa animasi bila pengguna memilih
 * kurangi gerakan (placeholder diam berisi contoh pertama). Placeholder diubah langsung lewat ref
 * supaya tidak me-render ulang tiap huruf. Tingginya mengikuti isi (autoGrow).
 */
export function TypingTextarea({ examples, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { examples: string[] }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const t = useT();
  const key = examples.map((x) => t(x)).join("\n");
  const still = props.placeholder ?? "";
  useEffect(() => {
    const el = ref.current;
    const list = key.split("\n").filter(Boolean);
    if (!el) return;
    // Tanpa contoh: pastikan sisa animasi sebelumnya tidak tertinggal di placeholder.
    if (list.length === 0) { el.placeholder = still; return; }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.placeholder = list[0];
      return;
    }
    let i = 0, n = 0, erasing = false, timer = 0;
    const step = () => {
      if (el.value) { timer = window.setTimeout(step, 500); return; }
      const text = list[i % list.length];
      if (!erasing) {
        n++;
        el.placeholder = text.slice(0, n);
        if (n >= text.length) { erasing = true; timer = window.setTimeout(step, HOLD_MS); return; }
        timer = window.setTimeout(step, TYPE_MS);
      } else {
        n--;
        el.placeholder = text.slice(0, Math.max(n, 0));
        if (n <= 0) { erasing = false; i++; timer = window.setTimeout(step, 400); return; }
        timer = window.setTimeout(step, ERASE_MS);
      }
    };
    timer = window.setTimeout(step, 600);
    return () => window.clearTimeout(timer);
  }, [key, still]);
  // Setelah terkirim, React mengosongkan form lewat reset: kotaknya kembali satu baris.
  useEffect(() => {
    const form = ref.current?.form;
    const reset = () => requestAnimationFrame(() => autoGrow(ref.current));
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, []);
  return <textarea ref={ref} {...props} onInput={(e) => autoGrow(e.currentTarget)} />;
}

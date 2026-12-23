"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PutTarget } from "@/lib/storage";
import { MAX_IMAGES_PER_MESSAGE } from "../config";
import { m } from "../i18n";
import { shrink } from "./chatThumb";
import { OFFLINE, putFile, UploadError } from "./uploadClient";

export const CHAT_IMAGE_TYPES = "image/jpeg,image/png,image/webp,image/gif";

export type Picked = { key: number; name: string; preview: string | null; pct: number; state: "unggah" | "siap" | "gagal"; id?: number; error?: string };

/**
 * Gambar yang dipilih untuk pesan berikutnya. Diunggah langsung ke object storage begitu dipilih, satu per
 * satu, supaya kirim terasa cepat. Yang dilepas atau tidak jadi dikirim dibersihkan server setelah sehari.
 */
export function useChatImages(room: string) {
  const [items, setItems] = useState<Picked[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const seq = useRef(0);
  const live = useRef(new Map<number, { xhr: XMLHttpRequest | null; url: string | null }>());
  const chain = useRef<Promise<void>>(Promise.resolve());

  const patch = (key: number, p: Partial<Picked>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));

  const drop = useCallback((key: number) => {
    const job = live.current.get(key);
    live.current.delete(key);
    job?.xhr?.abort();
    if (job?.url) URL.revokeObjectURL(job.url);
  }, []);

  // Pindah ruang: hentikan unggahan yang masih berjalan.
  useEffect(() => {
    const jobs = live.current;
    return () => { for (const key of [...jobs.keys()]) drop(key); };
  }, [drop]);

  const busy = items.some((i) => i.state === "unggah");
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  async function upload(key: number, file: File) {
    const job = live.current.get(key);
    if (!job) return; // sudah dilepas saat mengantre
    try {
      const { width, height, thumb } = await shrink(file);
      if (!live.current.has(key)) return;
      job.url = URL.createObjectURL(thumb ?? file);
      patch(key, { preview: job.url });
      const r = await fetch("/chat/gambar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ r: room, name: file.name, mime: file.type, size: file.size, width, height, thumb: thumb !== null }) });
      const j = (await r.json().catch(() => null)) as { id?: number; put?: PutTarget; thumbPut?: PutTarget | null; error?: string } | null;
      if (!r.ok || !j?.id || !j.put) throw new UploadError(j?.error ?? OFFLINE);
      if (!live.current.has(key)) return;
      const track = (xhr: XMLHttpRequest) => { job.xhr = xhr; };
      // Versi kecil hanya untuk tampilan: bila gagal, server memakai gambar aslinya.
      if (thumb && j.thumbPut) await putFile(j.thumbPut, thumb, () => {}, track).catch(() => {});
      if (!live.current.has(key)) return;
      await putFile(j.put, file, (pct) => patch(key, { pct }), track);
      job.xhr = null;
      patch(key, { state: "siap", pct: 100, id: j.id });
    } catch (e) {
      patch(key, { state: "gagal", error: e instanceof UploadError ? e.message : OFFLINE });
    }
  }

  function add(files: File[]) {
    setProblem(null);
    const images = files.filter((f) => CHAT_IMAGE_TYPES.split(",").includes(f.type));
    if (images.length < files.length) setProblem(m("Gunakan gambar JPG, PNG, WebP, atau GIF.", "Use a JPG, PNG, WebP, or GIF image."));
    const left = MAX_IMAGES_PER_MESSAGE - items.length;
    if (images.length > left) setProblem(m(`Maksimal ${MAX_IMAGES_PER_MESSAGE} gambar per pesan.`, `Up to ${MAX_IMAGES_PER_MESSAGE} images per message.`));
    const jobs = images.slice(0, Math.max(0, left)).map((file) => ({ key: ++seq.current, file }));
    for (const { key } of jobs) live.current.set(key, { xhr: null, url: null });
    setItems((xs) => [...xs, ...jobs.map(({ key, file }) => ({ key, name: file.name, preview: null, pct: 0, state: "unggah" as const }))]);
    for (const { key, file } of jobs) chain.current = chain.current.then(() => upload(key, file));
  }

  function remove(key: number) {
    drop(key);
    setProblem(null);
    setItems((xs) => xs.filter((x) => x.key !== key));
  }

  /** Lepas gambar yang sudah terkirim; yang ditambahkan selama pengiriman tetap ada. */
  function sent(ids: number[]) {
    for (const i of items) if (i.id && ids.includes(i.id)) drop(i.key);
    setItems((xs) => xs.filter((x) => !x.id || !ids.includes(x.id)));
  }

  return { items, busy, problem, add, remove, sent };
}

"use client";

// Perubahan warna dan letak benda di model 3D: keadaan sekarang, urungkan, dan penyimpanan otomatis.
import { useCallback, useEffect, useRef, useState } from "react";
import { patched, type Edit, type Edits } from "./edit3d";
import type { ModelHandle } from "./modelScene3d";

export type Patch = [number, Edit | null][];
export type SaveEdits = (patch: Patch) => Promise<boolean>;
const MAX_UNDO = 100, CHUNK = 1000; // server menerima paling banyak 2000 benda sekali kirim

export function useModelEdits(initial: Edits, handle: () => ModelHandle | null, save: SaveEdits) {
  const [edits, setEdits] = useState(initial);
  const [past, setPast] = useState<{ back: Patch; tag?: string }[]>([]);
  const [failed, setFailed] = useState(false);
  const live = useRef(initial), waiting = useRef(new Map<number, Edit | null>()), sending = useRef(false), saver = useRef(save);
  useEffect(() => { saver.current = save; }, [save]);

  const flush = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    let ok = true;
    while (ok && waiting.current.size) {
      const batch = [...waiting.current].slice(0, CHUNK);
      for (const [id] of batch) waiting.current.delete(id);
      ok = await saver.current(batch).catch(() => false);
      // Yang gagal dikirim ulang nanti, kecuali bendanya sudah diubah lagi.
      if (!ok) for (const [id, e] of batch) if (!waiting.current.has(id)) waiting.current.set(id, e);
    }
    sending.current = false;
    setFailed(!ok);
  }, []);

  const put = useCallback((patch: Patch) => {
    live.current = patched(live.current, patch);
    setEdits(live.current);
    handle()?.edit(patch);
    for (const [id, e] of patch) waiting.current.set(id, e);
  }, [handle]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** `tag` = perubahan beruntun yang diurungkan sekaligus, misalnya selama warna digeser di pemilih warna. */
  const change = useCallback((patch: Patch, tag?: string) => {
    if (!patch.length) return;
    const back: Patch = patch.map(([id]) => [id, live.current[id] ?? null]);
    put(patch);
    setPast((p) => (tag && p.at(-1)?.tag === tag ? p : [...p, { back, tag }].slice(-MAX_UNDO)));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), tag ? 400 : 0);
  }, [put, flush]);
  const undo = useCallback(() => {
    const last = past.at(-1);
    if (!last) return;
    setPast((p) => p.slice(0, -1));
    put(last.back);
    void flush();
  }, [past, put, flush]);

  useEffect(() => {
    // Perubahan yang masih dalam perjalanan tidak hilang tanpa pemberitahuan saat halaman ditutup.
    const queue = waiting.current;
    const warn = (e: BeforeUnloadEvent) => { if (queue.size || sending.current) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      clearTimeout(timer.current);
      if (queue.size) void flush();
    };
  }, [flush]);

  /** Menerapkan semua perubahan ke adegan: saat model selesai dimuat, dan setelah desain aslinya diperlihatkan. */
  const load = useCallback(() => handle()?.edit(Object.entries(live.current).map(([id, e]) => [Number(id), e])), [handle]);
  /** Perubahan yang sudah tersimpan milik benda tambahan yang baru selesai dimuat. */
  const adopt = useCallback((id: number, e: Edit) => {
    live.current = patched(live.current, [[id, e]]);
    setEdits(live.current);
    handle()?.edit([[id, e]]);
  }, [handle]);
  /** Benda tambahan dihapus: perubahannya tidak disimpan dan tidak bisa diurungkan lagi. */
  const forget = useCallback((id: number) => {
    live.current = patched(live.current, [[id, null]]);
    setEdits(live.current);
    waiting.current.delete(id);
    setPast((p) => p.flatMap((x) => { const back = x.back.filter(([o]) => o !== id); return back.length ? [{ ...x, back }] : []; }));
  }, []);
  const get = useCallback((id: number): Edit | undefined => live.current[id], []);
  return { edits, get, change, undo, canUndo: past.length > 0, failed, retry: () => void flush(), load, adopt, forget };
}

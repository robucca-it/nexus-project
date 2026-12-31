"use client";

// Benda tambahan di penampil Model 3D: memuat yang tersimpan, menambah, mengubah tinggi, dan menghapus.
// Nomor benda di katalog hanya berlaku di browser ini (urutannya bergantung pada yang selesai diunduh), jadi server selalu
// memakai nomor barisnya sendiri.
import { useCallback, useEffect, useRef, useState } from "react";
import type { MadeState, Making } from "../modelObjects";
import type { Pick, PhotoPick, Source } from "./AddObject";
import type { Edit, Move } from "./edit3d";
import { norm } from "./edit3d";
import type { Added, At, ModelHandle } from "./modelScene3d";
import type { Patch, SaveEdits } from "./useModelEdits";
import { m } from "../i18n";

/** Benda tambahan yang tersimpan, dengan alamat filenya untuk pembuka halaman ini. */
export type SavedObject = Added & { id: number; edit: Edit | null };
export type ObjectTools = {
  projectId: number; sources: Source[]; maxBytes: number;
  add(o: Pick & { at: At }): Promise<{ ok: true; id: number } | { ok: false; error: string }>;
  resize(id: number, height: number): Promise<boolean>;
  remove(id: number): Promise<boolean>;
  saveEdits(patch: [number, Edit | null][]): Promise<boolean>;
  /** Membuat benda dari foto; tidak ada bila Generate 3D belum aktif. */
  photo?: {
    maxBytes: number; variants: { value: string; label: string }[]; making: Making[];
    make(p: PhotoPick): Promise<{ ok: true; id: number } | { ok: false; error: string }>;
    state(job: number): Promise<MadeState | null>;
  };
};
type Row = { db: Promise<number | null>; height: number };
const POLL_MS = 5000;
const FAILED = m("Tidak dapat terhubung ke server. Coba lagi.", "Could not connect to the server. Try again.");

export function useAdded(saved: SavedObject[], tools: ObjectTools | undefined, save: SaveEdits, handle: () => ModelHandle | null, changed: () => void) {
  const [first] = useState(saved); // penampil tidak dimuat ulang saat halaman disegarkan
  const [heights, setHeights] = useState<Record<number, number>>({});
  const [notice, setNotice] = useState<{ text: string; at: number; kind: "ok" | "err" } | null>(null);
  const [sent, setSent] = useState<Making[]>([]), [over, setOver] = useState<number[]>([]), [made, setMade] = useState<(Pick & { job: number })[]>([]), [results, setResults] = useState<Source[]>([]);
  const rows = useRef(new Map<number, Row>()), fresh = useRef<{ id: number; pick: Pick } | null>(null), live = useRef({ tools, save, changed });
  useEffect(() => { live.current = { tools, save, changed }; });
  const tell = useCallback((text: string, kind: "ok" | "err" = "err") => setNotice({ text, at: Date.now(), kind }), []);
  const track = useCallback((id: number, row: Row) => { rows.current.set(id, row); setHeights((h) => ({ ...h, [id]: row.height })); live.current.changed(); }, []);

  /** Setelah modelnya tampil. `adopt` menerapkan perubahan tersimpan tiap benda. */
  const bring = useCallback(async (adopt: (id: number, e: Edit) => void) => {
    const h = handle();
    let lost = 0;
    for (const o of first) {
      try {
        const id = await h!.add({ src: o.src, name: o.name, height: o.height, at: o.at });
        track(id, { db: Promise.resolve(o.id), height: o.height });
        if (o.edit) adopt(id, o.edit);
      } catch { lost++; }
      if (handle() !== h) return; // penampil sudah ditutup
    }
    if (lost) tell(m(`${lost} benda tambahan gagal dimuat. Muat ulang halaman.`, `${lost} added objects could not be loaded. Reload the page.`));
  }, [first, handle, track, tell]);

  /** Perubahan benda bawaan dan benda tambahan disimpan di tempat berbeda. */
  const saveAll = useCallback<SaveEdits>(async (patch) => {
    const base: Patch = [], own: Patch = [];
    for (const [id, e] of patch) {
      const row = rows.current.get(id);
      if (!row) { base.push([id, e]); continue; }
      const db = await row.db;
      if (db !== null) own.push([db, e]);
    }
    const { save, tools } = live.current;
    return (!base.length || (await save(base))) && (!own.length || (tools ? await tools.saveEdits(own) : false));
  }, []);

  /** Menaruh benda baru di adegan; belum disimpan sampai `settle`. Hasilnya nomor bendanya. */
  const place = async (pick: Pick): Promise<number> => {
    const id = await handle()!.add({ src: `/files/${pick.source}`, name: pick.name, height: pick.height, at: null });
    fresh.current = { id, pick };
    live.current.changed();
    return id;
  };
  /** Mode pindah berakhir. true = bendanya benda baru dan sudah ditangani di sini. */
  const settle = (id: number, keep: boolean, move: Move | undefined): boolean => {
    const h = handle(), now = fresh.current;
    if (!h || now?.id !== id) return false;
    fresh.current = null;
    if (!keep) { h.remove(id); live.current.changed(); return true; }
    const from = h.addedAt(id), to = [0, 1, 2].map((i) => Math.round((from[i] + (move?.[i] ?? 0)) * 1e4) / 1e4);
    const at: At = [to[0], to[1], to[2], norm(from[3] + (move?.[3] ?? 0))];
    h.refit(id, { at }, undefined);
    const db = live.current.tools!.add({ ...now.pick, at }).catch(() => ({ ok: false as const, error: FAILED })).then((r) => {
      if (r.ok) return r.id;
      handle()?.remove(id);
      setHeights(({ [id]: _, ...rest }) => rest);
      live.current.changed();
      tell(r.error);
      return null;
    });
    track(id, { db, height: now.pick.height });
    return true;
  };

  const resize = async (id: number, height: number, edit: Edit | undefined) => {
    const row = rows.current.get(id), db = await row?.db;
    if (!row || !db || !(await live.current.tools?.resize(db, height).catch(() => false))) return tell(m("Tinggi benda belum tersimpan. Coba lagi.", "The object height was not saved. Try again."));
    handle()?.refit(id, { height }, edit);
    track(id, { ...row, height });
  };
  /** true = terhapus. Nomornya tetap dicatat, supaya perubahan yang masih di jalan tidak dianggap milik benda bawaan. */
  const remove = async (id: number): Promise<boolean> => {
    const db = await rows.current.get(id)?.db;
    if (!db || !(await live.current.tools?.remove(db).catch(() => false))) { tell(m("Benda belum terhapus. Coba lagi.", "The object was not deleted. Try again.")); return false; }
    handle()?.remove(id);
    setHeights(({ [id]: _, ...rest }) => rest);
    live.current.changed();
    return true;
  };

  // Benda dari foto: ditunggu di sini, bukan di panelnya, supaya panel boleh ditutup dan tur tetap dipakai.
  const making = [...(tools?.photo?.making ?? []), ...sent].filter((x, i, all) => !over.includes(x.id) && all.findIndex((y) => y.id === x.id) === i);
  const waiting = useRef(making), key = making.map((x) => x.id).join();
  useEffect(() => { waiting.current = making; });
  useEffect(() => {
    if (!key) return;
    let stop = false, timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      for (const { id, name, height } of waiting.current) {
        const s = await live.current.tools?.photo?.state(id).catch(() => ({ at: "busy" as const })); // jaringan putus sesaat: dicoba lagi
        if (stop) return;
        if (s?.at === "busy") continue;
        setOver((v) => [...v, id]);
        if (s?.at === "done") { setResults((v) => [s.source, ...v]); setMade((v) => [...v, { job: id, source: s.source.id, name, height }]); }
        else tell(m(`${name} gagal dibuat: ${s?.error ?? "permintaannya tidak ditemukan."}`, `${name} could not be created: ${s?.error ?? "the request was not found."}`));
      }
      timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    return () => { stop = true; clearTimeout(timer); };
  }, [key, tell]);
  const make = async (p: PhotoPick): Promise<string | null> => {
    const r = await live.current.tools!.photo!.make(p).catch(() => ({ ok: false as const, error: FAILED }));
    if (!r.ok) return r.error;
    setSent((v) => [...v, { id: r.id, name: p.name, height: p.height }]);
    return null;
  };
  const taken = useCallback((job: number) => setMade((v) => v.filter((x) => x.job !== job)), []);
  return { making, made, results, make, taken, tell, heights, notice, bring, saveAll, place, settle, resize, remove };
}

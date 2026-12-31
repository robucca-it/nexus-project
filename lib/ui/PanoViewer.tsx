"use client";

import { startTransition, useCallback, useEffect, useLayoutEffect, useOptimistic, useRef, useState, type PointerEvent as Press } from "react";
import { flushSync } from "react-dom";
import { Icon } from "./Icon";
import { arrival, type Look } from "./pano360";
import type { PanoHandle } from "./panoScene3d";
import { useStageFull } from "./stageFull";
import { Toast } from "./Toast";
import { useT } from "./Lang";
import { m } from "../i18n";

type Link = Look & { to: number };
export type PanoScene = { id: number; title: string; src: string; links: Link[] };
/** Hasil: pesan kesalahan, atau null bila tersimpan. */
type Edit = { place(from: number, to: number, look: Look): Promise<string | null>; remove(a: number, b: number): Promise<string | null> };
type Change = { from: number; to: number; look: Look | null };
/** Yang sedang diatur: titik baru di `look`, atau titik yang sudah ada menuju `to`. */
type Draft = { look: Look } | { to: number };

const LOST = m("Tidak dapat terhubung ke server. Coba lagi.", "Could not reach the server. Try again.");
const message = (e: unknown) => (e instanceof Error && e.message.includes("\u001e") ? e.message : m("Tur gagal dimuat. Periksa koneksi, lalu muat ulang halaman.", "The tour could not be loaded. Check your connection and reload the page."));

// Tur 360: satu penampil, beberapa ruang. Berpindah lewat titik di dalam gambar atau tombol nama ruang, tanpa
// memuat ulang halaman. Dipakai di halaman tim dan halaman klien; `edit` (halaman tim) = titiknya bisa diatur.
export function PanoViewer({ scenes: saved, edit }: { scenes: PanoScene[]; edit?: Edit }) {
  const t = useT();
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const fade = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [handle, setHandle] = useState<PanoHandle | null>(null);
  const [shown, setShown] = useState<{ id: number; flat: boolean } | null>(null);
  const [going, setGoing] = useState<number | null>(null);
  const [fail, setFail] = useState<{ text: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const { full, turned, toggle } = useStageFull(stage);
  // Titik yang baru dipasang, digeser, atau dihapus langsung tampil; bila gagal disimpan, kembali sendiri.
  const [scenes, change] = useOptimistic(saved, (list, c: Change) =>
    list.map((s) => (s.id !== c.from ? s : { ...s, links: [...s.links.filter((l) => l.to !== c.to), ...(c.look ? [{ ...c.look, to: c.to }] : [])] })));

  const active = scenes.find((s) => s.id === shown?.id) ?? null;
  const first = scenes[0] ?? null;
  const target = scenes.find((s) => s.id === going) ?? active ?? first;

  /** Semua titik diletakkan ulang setiap kali pandangan berubah, langsung di DOM tanpa render React. */
  const placeAll = useCallback((h: PanoHandle | null) => {
    for (const el of layer.current?.children ?? []) {
      const b = el as HTMLElement, at = h?.place({ lon: Number(b.dataset.lon), lat: Number(b.dataset.lat) });
      b.style.visibility = at ? "visible" : "hidden";
      if (at) b.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
    }
  }, []);
  useLayoutEffect(() => placeAll(handle));

  const go = useCallback(async (h: PanoHandle, to: PanoScene, link?: Look & { back: Link | undefined }) => {
    setGoing(to.id);
    setDraft(null);
    setFail(null);
    try {
      const got = await h.show(to.src, arrival(link?.back), link);
      // Titik ruang baru harus muncul bersamaan dengan gambarnya. Rasio 2:1 = equirectangular; gambar lain tampil melar.
      if (got) flushSync(() => { setShown({ id: to.id, flat: Math.abs(got.ratio - 2) > 0.1 }); setGoing(null); });
    } catch (e) {
      setGoing(null);
      setFail({ text: message(e) });
    }
  }, []);

  const tapped = useRef<(look: Look) => void>(() => {});
  useEffect(() => { tapped.current = (look) => { if (editing && active && going === null) setDraft({ look }); }; });

  useEffect(() => {
    const el = canvas.current, over = fade.current;
    if (!el || !over) return;
    let gone = false, h: PanoHandle | null = null;
    import("./panoScene3d")
      .then(({ mountPano }) => {
        if (gone) return;
        h = mountPano(el, over, { onDraw: () => placeAll(h), onTap: (look) => tapped.current(look) });
        setHandle(h);
      })
      .catch((e) => { if (!gone) setFail({ text: message(e) }); });
    return () => {
      gone = true;
      h?.dispose();
      setHandle(null);
      setShown(null);
    };
  }, [placeAll]);

  // Ruang pertama saat dibuka. Ruang yang sedang tampil juga bisa dihapus (oleh orang ini atau orang lain)
  // tanpa halaman dimuat ulang: pandangan lalu pindah ke ruang pertama yang masih ada.
  const lost = handle && first && !active ? first : null, lostId = lost?.id;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- memuat gambar ke kanvas; statusnya mengikuti kanvas itu
    if (handle && lost) void go(handle, lost);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hanya saat ruangnya berganti, bukan setiap data baru
  }, [handle, lostId, go]);

  // Di komputer, ruang yang bisa dituju diunduh lebih dulu. Di HP tidak, supaya kuota data tidak terpakai diam-diam.
  const next = active?.links.map((l) => scenes.find((s) => s.id === l.to)?.src).filter(Boolean).join("\n");
  useEffect(() => {
    if (handle && next && matchMedia("(pointer: fine)").matches) void handle.preload(next.split("\n"));
  }, [handle, next]);

  const drag = useRef<{ x: number; y: number; look: Look | null } | null>(null);
  if (!first || !target) return null;

  const store = (changes: Change[], run: () => Promise<string | null>) => {
    setDraft(null);
    setFail(null);
    startTransition(async () => {
      changes.forEach(change);
      const err = await run().catch(() => LOST);
      if (err) setFail({ text: err });
    });
  };
  const put = (to: number, look: Look) => active && edit && store([{ from: active.id, to, look }], () => edit.place(active.id, to, look));
  const erase = (to: number) => active && edit && store([{ from: active.id, to, look: null }, { from: to, to: active.id, look: null }], () => edit.remove(active.id, to));
  const enter = (l: Link) => {
    const to = scenes.find((s) => s.id === l.to);
    if (handle && active && to) void go(handle, to, { ...l, back: to.links.find((x) => x.to === active.id) });
  };

  const press = (e: Press<HTMLButtonElement>) => {
    if (!editing) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, look: null };
  };
  const slide = (e: Press<HTMLButtonElement>) => {
    const d = drag.current, b = e.currentTarget;
    if (!d || !handle || (!d.look && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6)) return;
    d.look = handle.lookAt(e);
    b.dataset.lon = String(d.look.lon);
    b.dataset.lat = String(d.look.lat);
    placeAll(handle);
  };

  const fullLabel = full ? t("Keluar layar penuh", "Exit full screen") : t("Layar penuh", "Full screen");
  const editLabel = editing ? t("Selesai mengatur", "Done editing") : t("Atur titik pindah", "Edit move points");
  const rooms = scenes.length > 1 && (
    <div className="pano-rooms" role="group" aria-label={t("Pilih ruang", "Select room")}>
      {scenes.map((s) => <button type="button" key={s.id} className={`small ${s.id === target.id ? "" : "ghost"}`} aria-pressed={s.id === target.id} onClick={() => { if (handle && s.id !== target.id) void go(handle, s); }}>{s.title}</button>)}
    </div>
  );
  const others = scenes.filter((s) => s.id !== active?.id);
  const chosen = draft && "to" in draft ? { link: active?.links.find((l) => l.to === draft.to), title: scenes.find((s) => s.id === draft.to)?.title } : null;
  const fresh = draft && "look" in draft ? draft.look : null;
  return (
    <div className="pano">
      <div className={full ? "pano-stage full" : "pano-stage"} ref={stage}>
        <div className="m3d-turn" data-turn={turned ? "" : undefined}>
          <canvas ref={canvas} tabIndex={0} role="img" className={editing ? "editing" : undefined} aria-label={t(`Panorama 360°: ${target.title}`, `360° panorama: ${target.title}`)} />
          <canvas ref={fade} className="pano-fade" width={0} aria-hidden="true" />
          <div className="pano-pts" ref={layer}>
            {active?.links.map((l) => {
              const title = scenes.find((s) => s.id === l.to)?.title ?? "";
              return (
                <button type="button" key={`${active.id}-${l.to}`} className={`pano-pt${going === l.to ? " busy" : ""}`} data-lon={l.lon} data-lat={l.lat} aria-label={t(`Pindah ke ${title}`, `Move to ${title}`)}
                  onPointerDown={press} onPointerMove={slide} onPointerCancel={(e) => { drag.current = null; Object.assign(e.currentTarget.dataset, { lon: l.lon, lat: l.lat }); placeAll(handle); }}
                  onClick={() => {
                    const moved = drag.current?.look;
                    drag.current = null;
                    if (moved) put(l.to, moved);
                    else if (editing) setDraft({ to: l.to });
                    else enter(l);
                  }}>
                  <i><Icon name="up" /></i><span>{title}</span>
                </button>
              );
            })}
            {fresh && <span className="pano-pt new" key="baru" data-lon={fresh.lon} data-lat={fresh.lat}><i><Icon name="plus" /></i></span>}
          </div>
          {!shown && <div className="pano-over" role="status">{fail
            ? <div><p className="m3d-err">{t(fail.text)}</p>{handle && <button type="button" className="small ghost" onClick={() => void go(handle, target)}>{t("Coba lagi", "Try again")}</button>}</div>
            : <p>{t("Memuat…", "Loading…")}</p>}</div>}
          {/* Saat layar penuh tombolnya selalu ada, juga ketika ruang pertama belum tampil: di iPhone tidak ada jalan keluar lain. */}
          {(full || shown) && (
            <div className="m3d-hud">
              {edit && shown ? <div className="m3d-views"><button type="button" className="pano-edit" aria-pressed={editing} onClick={() => { setEditing(!editing); setDraft(null); }}><Icon name={editing ? "check" : "move"} />{editLabel}</button></div> : <span />}
              <div className="m3d-views"><button type="button" aria-label={fullLabel} title={fullLabel} onClick={toggle}><Icon name={full ? "shrink" : "expand"} /></button></div>
            </div>
          )}
          {editing && (
            <div className="pano-box" role="group" aria-label={t("Atur titik pindah", "Edit move points")}>
              {others.length === 0 ? <p>{t("Unggah panorama ruang lain terlebih dahulu.", "Upload a panorama of another room first.")}</p>
                : chosen?.link ? (
                  <>
                    <b>{chosen.title}</b>
                    <div className="row">
                      <button type="button" className="small" onClick={() => enter(chosen.link!)}>{t("Buka ruang", "Open room")}</button>
                      <button type="button" className="small ghost" onClick={() => erase(chosen.link!.to)}>{t("Hapus jalur", "Delete path")}</button>
                      <button type="button" className="small ghost" onClick={() => setDraft(null)}>{t("Batal", "Cancel")}</button>
                    </div>
                  </>
                ) : fresh ? (
                  <>
                    <b>{t("Titik ini menuju ke mana?", "Where does this point lead?")}</b>
                    <div className="row">
                      {others.map((s) => <button type="button" key={s.id} className="small ghost" onClick={() => put(s.id, fresh)}>{s.title}</button>)}
                      <button type="button" className="ib" aria-label={t("Batal", "Cancel")} title={t("Batal", "Cancel")} onClick={() => setDraft(null)}><Icon name="close" /></button>
                    </div>
                  </>
                ) : <p>{active?.links.length ? t("Ketuk gambar untuk menambah titik. Seret titik untuk menggeser, ketuk untuk menghapus.", "Tap the image to add a point. Drag a point to move it, tap it to delete.") : t("Ketuk gambar di tempat ruang lain berada.", "Tap the image where another room is.")}</p>}
            </div>
          )}
          {full && !editing && rooms}
          {fail && shown && <Toast on={fail} onClose={() => setFail(null)}>{t(fail.text)}</Toast>}
        </div>
      </div>
      {shown?.flat && <p className="muted pano-note">{t("Rasio gambar ini bukan 2:1 sehingga tampilannya dapat terdistorsi.", "This image does not have a 2:1 ratio, so it may appear distorted.")}</p>}
      {!full && rooms}
    </div>
  );
}

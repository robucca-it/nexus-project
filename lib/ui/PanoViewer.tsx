"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import type { PanoHandle } from "./panoScene3d";
import { useStageFull } from "./stageFull";
import { useT } from "./Lang";
import { m } from "../i18n";

export type PanoScene = { id: number; title: string; src: string };
type Phase = { at: "loading" } | { at: "ready"; flat: boolean } | { at: "error"; message: string };

// Tur 360: satu penampil, beberapa ruang. Tombol di bawahnya memindahkan pandangan ke ruang lain
// tanpa memuat ulang halaman. Dipakai di halaman tim dan halaman klien.
export function PanoViewer({ scenes, start }: { scenes: PanoScene[]; start?: number }) {
  const t = useT();
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const handle = useRef<PanoHandle | null>(null);
  const [current, setCurrent] = useState(() => scenes.find((s) => s.id === start)?.id ?? scenes[0]?.id ?? 0);
  const [phase, setPhase] = useState<Phase>({ at: "loading" });
  const { full, turned, toggle } = useStageFull(stage);
  // Ruang yang sedang tampil bisa dihapus (oleh orang ini atau orang lain) tanpa halaman dimuat ulang:
  // pandangan lalu pindah ke ruang pertama yang masih ada.
  const active = scenes.find((s) => s.id === current) ?? scenes[0] ?? null;
  const src = active?.src ?? null;
  const want = useRef(src);

  useEffect(() => {
    want.current = src;
    if (src) handle.current?.show(src);
  }, [src]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let gone = false;
    import("./panoScene3d")
      .then(({ mountPano }) => {
        if (gone) return;
        handle.current = mountPano(el, {
          onLoading: () => setPhase({ at: "loading" }),
          // Panorama equirectangular berasio 2:1; gambar lain tetap tampil tetapi akan terlihat melar.
          onReady: ({ ratio }) => setPhase({ at: "ready", flat: Math.abs(ratio - 2) > 0.1 }),
          onError: (message) => setPhase({ at: "error", message }),
        });
        if (want.current) handle.current.show(want.current);
      })
      .catch(() => { if (!gone) setPhase({ at: "error", message: m("Tur gagal dimuat. Periksa koneksi, lalu muat ulang halaman.", "The tour could not be loaded. Check your connection and reload the page.") }); });
    return () => {
      gone = true;
      handle.current?.dispose();
      handle.current = null;
    };
  }, []);

  if (!active) return null;
  const fullLabel = full ? t("Keluar layar penuh", "Exit full screen") : t("Layar penuh", "Full screen");
  const rooms = scenes.length > 1 && (
    <div className="pano-rooms" role="group" aria-label={t("Pilih ruang", "Select room")}>
      {scenes.map((s) => <button type="button" key={s.id} className={`small ${s.id === active.id ? "" : "ghost"}`} aria-pressed={s.id === active.id} onClick={() => setCurrent(s.id)}>{s.title}</button>)}
    </div>
  );
  return (
    <div className="pano">
      <div className={full ? "pano-stage full" : "pano-stage"} ref={stage}>
        <div className="m3d-turn" data-turn={turned ? "" : undefined}>
          <canvas ref={canvas} tabIndex={0} role="img" aria-label={t(`Panorama 360°: ${active.title}`, `360° panorama: ${active.title}`)} />
          {phase.at !== "ready" && <div className="pano-over" role="status">{phase.at === "loading" ? <p>{t("Memuat…", "Loading…")}</p> : <p className="m3d-err">{t(phase.message)}</p>}</div>}
          {/* Saat layar penuh tombolnya selalu ada, juga ketika ruang lain sedang dimuat: di iPhone tidak ada jalan keluar lain. */}
          {(full || phase.at === "ready") && (
            <div className="m3d-hud"><span />
              <div className="m3d-views"><button type="button" aria-label={fullLabel} title={fullLabel} onClick={toggle}><Icon name={full ? "shrink" : "expand"} /></button></div>
            </div>
          )}
          {full && rooms}
        </div>
      </div>
      {phase.at === "ready" && phase.flat && <p className="muted pano-note">{t("Rasio gambar ini bukan 2:1 sehingga tampilannya dapat terdistorsi.", "This image does not have a 2:1 ratio, so it may appear distorted.")}</p>}
      {!full && rooms}
    </div>
  );
}

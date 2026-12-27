// Layar penuh untuk panggung 3D, termasuk di HP. Di HP tampilannya selalu mendatar:
// - Android: layar penuh asli, lalu orientasi dikunci mendatar.
// - iPhone: Safari tidak punya layar penuh untuk elemen biasa dan tidak bisa mengunci orientasi, jadi
//   panggung ditaruh di lapisan teratas halaman (popover) dan isinya diputar 90° lewat CSS selama HP
//   dipegang tegak. Bila rotasi HP aktif dan layarnya ikut mendatar, putaran CSS dilepas.
import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from "react";

type Rect = { left: number; top: number; right: number; width: number; height: number };

/** Titik layar menjadi titik di dalam elemen (0,0 = kiri atas elemen), juga saat isinya diputar 90° searah jarum jam. */
export function localPoint(x: number, y: number, r: Rect, turned: boolean): { x: number; y: number; w: number; h: number } {
  return turned ? { x: y - r.top, y: r.right - x, w: r.height, h: r.width } : { x: x - r.left, y: y - r.top, w: r.width, h: r.height };
}

/** Letak penunjuk di dalam `el`. Pakai ini, bukan clientX/clientY langsung, untuk semua sentuhan di panggung 3D. */
export const pointIn = (el: Element, e: { clientX: number; clientY: number }) =>
  localPoint(e.clientX, e.clientY, el.getBoundingClientRect(), el.closest("[data-turn]") !== null);

const PHONE = "(hover: none) and (pointer: coarse) and (max-width: 600px), (hover: none) and (pointer: coarse) and (max-height: 600px)";
const UPRIGHT = "(hover: none) and (pointer: coarse) and (max-width: 600px) and (orientation: portrait)";
type Mode = "off" | "native" | "page";

export function useStageFull(stage: RefObject<HTMLElement | null>) {
  const [mode, setMode] = useState<Mode>("off");
  const [upright, setUpright] = useState(false);

  const exit = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    setMode("off");
  }, []);
  const enter = async () => {
    const el = stage.current;
    if (!el) return;
    if (document.fullscreenEnabled && typeof el.requestFullscreen === "function") {
      try {
        await el.requestFullscreen({ navigationUI: "hide" });
        if (matchMedia(PHONE).matches) {
          // Tidak semua browser bisa mengunci; bila gagal, putaran CSS yang membuatnya mendatar.
          const o = screen.orientation as (ScreenOrientation & { lock?(to: string): Promise<void> }) | undefined;
          await Promise.race([o?.lock?.("landscape").catch(() => {}), new Promise((r) => setTimeout(r, 1000))]);
        }
        if (document.fullscreenElement === el) setMode("native");
        return;
      } catch { /* ditolak browser (mis. di dalam aplikasi lain): pakai layar penuh di halaman */ }
    }
    setMode("page");
  };

  useEffect(() => {
    const mq = matchMedia(UPRIGHT);
    const sync = () => setUpright(mq.matches);
    const left = () => { if (!document.fullscreenElement) setMode("off"); }; // tombol kembali Android atau Esc
    sync();
    mq.addEventListener("change", sync);
    document.addEventListener("fullscreenchange", left);
    return () => { mq.removeEventListener("change", sync); document.removeEventListener("fullscreenchange", left); };
  }, []);

  useLayoutEffect(() => {
    const el = stage.current;
    if (mode !== "page" || !el || typeof el.showPopover !== "function") return;
    el.setAttribute("popover", "manual");
    el.showPopover();
    return () => { if (el.matches(":popover-open")) el.hidePopover(); el.removeAttribute("popover"); };
  }, [mode, stage]);

  const full = mode !== "off";
  return { full, turned: full && upright, toggle: () => { if (full) exit(); else void enter(); }, exit };
}

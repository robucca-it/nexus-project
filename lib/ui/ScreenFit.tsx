"use client";

import { useEffect } from "react";

// Halaman setinggi layar (chat, Sora, ruang generate) dikunci di tempat lewat CSS. Papan ketik iPhone tidak mengecilkan
// halaman, melainkan menggesernya, jadi selama papan ketik terbuka bidang yang benar-benar terlihat dikirim ke CSS:
// --vt (jarak atas), --vh (tinggi), dan html[data-kb].
export function ScreenFit() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    const fit = () => {
      if (vv.scale > 1.01) return; // sedang diperbesar dengan dua jari, bukan papan ketik
      const open = root.clientHeight - vv.height > 120; // lebih tinggi dari bilah alamat browser
      if (open) {
        root.style.setProperty("--vt", `${vv.offsetTop}px`);
        root.style.setProperty("--vh", `${vv.height}px`);
      } else if (root.hasAttribute("data-kb") && scrollY > 0 && document.querySelector("main > :is(.team, .mbc)")) {
        scrollTo(0, 0); // Safari kadang meninggalkan halaman tergeser setelah papan ketik ditutup
      }
      root.toggleAttribute("data-kb", open);
    };
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => { vv.removeEventListener("resize", fit); vv.removeEventListener("scroll", fit); root.removeAttribute("data-kb"); };
  }, []);
  return null;
}

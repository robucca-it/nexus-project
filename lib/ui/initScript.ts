// Dijalankan di <head> sebelum halaman tampil: terapkan tema dan status sidebar tersimpan tanpa kedip.
// Sengaja di modul biasa (bukan "use client"): string dari modul client tidak bisa digabung di server.
export const THEME_KEY = "narta-theme";
export const SIDEBAR_KEY = "narta-sidebar";

export const initScript =
  `try{var t=localStorage.getItem("${THEME_KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}` +
  `try{if(localStorage.getItem("${SIDEBAR_KEY}")==="mini")document.documentElement.dataset.side="mini"}catch(e){}`;

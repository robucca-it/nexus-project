type Box = { left: number; top: number; width: number; height: number };

/** Apakah titik ini mengenai gambar yang benar-benar tergambar di dalam kotak <img> ber-object-fit contain (di tengah)? */
export function onPicture(box: Box, natural: { width: number; height: number }, x: number, y: number): boolean {
  if (!natural.width || !natural.height) return false; // belum dimuat
  const scale = Math.min(box.width / natural.width, box.height / natural.height);
  const dx = Math.abs(x - (box.left + box.width / 2));
  const dy = Math.abs(y - (box.top + box.height / 2));
  return dx <= (natural.width * scale) / 2 && dy <= (natural.height * scale) / 2;
}

/**
 * Klik di luar isi pratinjau (dialog.lb): latar, celah, atau sisi kosong di samping gambar. Elemen <img> selalu
 * selebar layar, jadi sisi kosongnya harus dihitung sendiri. Tombol dan bingkai PDF bukan "di luar".
 */
export function outsidePreview(e: React.MouseEvent<HTMLElement>): boolean {
  const el = e.target;
  if (el instanceof HTMLImageElement) return !onPicture(el.getBoundingClientRect(), { width: el.naturalWidth, height: el.naturalHeight }, e.clientX, e.clientY);
  return el === e.currentTarget || (el instanceof HTMLElement && el.matches(".lb-body, .lb-bar"));
}

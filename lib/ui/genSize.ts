const BOX = 360;

/** Ukuran kotak tunggu mengikuti rasio hasil, sisi terpanjang 360px. */
export function loadingSize(ratio?: string | null): { width: number; aspectRatio: string } {
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(ratio ?? "");
  const w = m ? Number(m[1]) : 1;
  const h = m ? Number(m[2]) : 1;
  if (!(w > 0 && h > 0)) return { width: BOX, aspectRatio: "1 / 1" };
  return { width: w >= h ? BOX : Math.round((BOX * w) / h), aspectRatio: `${w} / ${h}` };
}

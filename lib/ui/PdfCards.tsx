"use client";

import { Icon } from "./Icon";
import { useT } from "./Lang";

export type PdfCard = { id: number; title: string; href: string };

// PDF buatan Sora: buka di tab baru atau unduh. Tidak ada data yang berubah, jadi tanpa tombol persetujuan.
export function PdfCards({ cards }: { cards: PdfCard[] }) {
  const t = useT();
  return (
    <div className="act-cards">
      {cards.map((c) => (
        <div key={c.id} id={`d${c.id}`} className="act-card">
          <div className="act-h"><Icon name="drawing" /><b>{c.title}</b><span className="act-st">PDF</span></div>
          <div className="act-btns">
            <a className="btn small" href={`${c.href}?unduh=1`} download><Icon name="download" />{t("Unduh", "Download")}</a>
            <a className="btn ghost small" href={c.href} target="_blank" rel="noopener">{t("Buka", "Open")}</a>
          </div>
        </div>
      ))}
    </div>
  );
}

"use client";

import { slideBlocks } from "@/lib/decks";
import { useT } from "./Lang";

export type SlideData = { id: number; title: string; body: string; src: string | null };

// Satu slide 16:9. Dipakai apa adanya di pratinjau penyunting, mode tayang, dan cetak: semua ukuran
// di dalamnya mengikuti lebar slide (satuan cqw), jadi tampilannya sama di ukuran berapa pun.
// Isinya teks polos; tidak ada HTML dari pengguna atau AI yang dirender.
export function SlideView({ slide, index, total, footer, hidden }: { slide: SlideData; index: number; total: number; footer: string; hidden?: boolean }) {
  const t = useT();
  const blocks = slideBlocks(slide.body);
  const cls = ["slide", index === 1 ? "cover" : "", slide.src ? "has-img" : "", slide.body.length > 300 ? "dense" : "", slide.title.length > 60 ? "long-t" : "", hidden ? "off" : ""].filter(Boolean).join(" ");
  return (
    <section className={cls} aria-label={t(`Slide ${index} dari ${total}${slide.title ? `: ${slide.title}` : ""}`, `Slide ${index} of ${total}${slide.title ? `: ${slide.title}` : ""}`)} aria-hidden={hidden || undefined}>
      <div className="slide-in">
        <div className="slide-t">
          {slide.title && <h2>{slide.title}</h2>}
          {blocks.map((b, i) => (b.kind === "p" ? <p key={i}>{b.text}</p> : <ul key={i}>{b.items.map((x, j) => <li key={j}>{x}</li>)}</ul>))}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- berkas di object storage lewat URL bertanda tangan; next/image tidak bisa mengambilnya */}
        {slide.src && <div className="slide-i"><img src={slide.src} alt="" /></div>}
      </div>
      <footer className="slide-f"><span>{footer}</span><span>{index} / {total}</span></footer>
    </section>
  );
}

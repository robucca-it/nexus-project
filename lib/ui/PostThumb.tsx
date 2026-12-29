"use client";

import { useState } from "react";
import { Icon } from "./Icon";

/** Gambar kecil dari server platform. Alamatnya bisa kedaluwarsa: bila gagal dimuat, ikon yang tampil. */
export function PostThumb({ src, video }: { src: string | null; video: boolean }) {
  const [bad, setBad] = useState(false);
  return (
    <span className="soc-th" aria-hidden="true">
      {src && !bad
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} />
        : <Icon name={video ? "video" : "photo"} />}
    </span>
  );
}

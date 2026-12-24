import type { ReactNode } from "react";
import { Avatar, colorOf } from "./Avatar";
import { Icon } from "./Icon";

/** Pemisah hari di daftar pesan. */
export function ChatDay({ children }: { children: ReactNode }) {
  return <div className="chat-day"><span>{children}</span></div>;
}

const AI_COLOR = "#5856d6"; // sama dengan warna menu Sora

/**
 * Satu pesan, dipakai semua ruang chat (chat tim, Sora, Moodboard, Pembuatan media). Pesan sendiri di kanan tanpa foto;
 * pesan orang lain dan AI di kiri. `first` = pesan pertama dari orang yang sama: hanya di situ ada nama.
 * Foto dan ekor ada di pesan terakhirnya, diatur lewat CSS.
 * `media` = gambar atau video di atas teks; `action` = tombol kecil di samping bubble (mis. hapus).
 * `quote` = pesan yang dibalas; `tag` dan `stamp` = tanda sebelum dan sesudah jam; `foot` = yang melayang di tepi bubble (reaksi, tombol menu).
 */
export function Bubble({ id, name, photo, ai, mine, first = true, media, text, time, dateTime, busy, action, quote, tag, stamp, foot }: {
  id?: string; name: string; photo?: string | null; ai?: boolean; mine?: boolean; first?: boolean;
  media?: ReactNode; text?: ReactNode; time?: string | null; dateTime?: string; busy?: boolean; action?: ReactNode;
  quote?: ReactNode; tag?: ReactNode; stamp?: ReactNode; foot?: ReactNode;
}) {
  return (
    <div id={id} aria-busy={busy || undefined} className={`msg tmsg ${mine ? "user" : "assistant"}${first ? " first" : ""}${media ? (text ? " pic" : " pic only") : ""}`}>
      {!mine && (ai ? <span className="av ai" aria-hidden="true"><Icon name="sparkle" /></span> : <Avatar name={name} photo={photo} />)}
      <div className="body">
        {!mine && first && <span className="who" style={{ "--c": ai ? AI_COLOR : colorOf(name) } as React.CSSProperties}>{name}</span>}
        {quote}
        {media}
        {text && <><span className="txt">{text}</span>{time && <span className="tm-gap" aria-hidden="true" />}</>}
        {time && <time className="tm num" dateTime={dateTime}>{tag}{time.replace(":", ".")}{stamp}</time>}
        {foot}
      </div>
      {action}
    </div>
  );
}

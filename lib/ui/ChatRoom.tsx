import Link from "next/link";
import type { ReactNode } from "react";
import type { RoomKey } from "../teamChat";
import { getT } from "../i18nServer";
import { Icon, type IconName } from "./Icon";
import { RoomPicker } from "./RoomPicker";

/**
 * Kerangka semua ruang setinggi layar (chat tim, Sora, Moodboard, Pembuatan media, Model 3D, Tur 360): satu kartu dengan
 * judul yang sekaligus tombol ganti ruang, daftar pesan, dan kotak tulis. Di HP tanpa kartu, tombol menu, dan tab bar;
 * jalan keluarnya tombol kembali di `.chat-bar`.
 * `label` = nama ruang yang sedang dibuka, `list` = isi daftar pilihannya (`pick` = nama tombolnya), `note` = keterangan kecil di samping judul,
 * `feature` = nama menunya (hanya tampil di HP, karena di desktop sudah terlihat di sidebar), `actions` = tombol di kanan judul.
 */
export async function ChatRoom({ title, label, pick, icon, list, unreadRoom, feature, note, actions, barActions = actions, back, alerts, className, children }: {
  title: string; label: string; pick: string; icon?: IconName; list: ReactNode; unreadRoom?: RoomKey; feature?: string; note?: ReactNode;
  actions?: ReactNode; barActions?: ReactNode; back: { href: string; label: string }; alerts?: ReactNode; className?: string; children: ReactNode;
}) {
  const t = await getT();
  return (
    <>
      <h1 className="sr">{title}</h1>
      <header className="chat-bar m-only">
        <Link href={back.href} className="chat-back" aria-label={t(`Kembali ke ${back.label}`, `Back to ${back.label}`)}><Icon name="back" /></Link>
        <div className="chat-name">
          <b aria-hidden="true">{label}</b>
          {(feature || note) && <span className="muted">{feature}{feature && note ? " · " : ""}{note}</span>}
        </div>
        <div className="chat-acts">{barActions}<RoomPicker label={label} pick={pick} icon={icon} room={unreadRoom} compact>{list}</RoomPicker></div>
      </header>
      {alerts}
      <div className="chat-wrap team">
        <section className={className ? `panel chat-main ${className}` : "panel chat-main"} aria-label={`${title}: ${label}`} data-drop={label}>
          <div className="ph2">
            <RoomPicker label={label} pick={pick} room={unreadRoom}>{list}</RoomPicker>
            {note && <span className="muted chat-note">{note}</span>}
            {actions && <div className="chat-acts">{actions}</div>}
          </div>
          {children}
        </section>
      </div>
    </>
  );
}

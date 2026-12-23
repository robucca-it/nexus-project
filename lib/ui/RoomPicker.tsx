"use client";

import { useRef } from "react";
import { Icon } from "./Icon";
import { useT } from "./Lang";
import { unreadSum, useUnread } from "./ChatUnread";

// Pemilih ruang chat untuk HP: satu tombol di judul yang membuka daftar ruang (isi sama dengan daftar di desktop).
export function RoomPicker({ label, room, children }: { label: string; room: string; children: React.ReactNode }) {
  const t = useT();
  const unread = unreadSum(useUnread().rooms, room);
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="rooms-b" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}
        aria-label={`${label}, ${t("ganti ruang", "switch room")}${unread ? `, ${t(`${unread} pesan baru di ruang lain`, `${unread} new in other rooms`)}` : ""}`}>
        <b>{label}</b>
        {unread > 0 && <span className="badge">{unread > 99 ? "99+" : unread}</span>}
        <Icon name="chevron" />
      </button>
      {/* Tutup saat latar disentuh (target = dialog itu sendiri) atau saat sebuah ruang dipilih. */}
      <dialog ref={dialog} className="rooms" aria-label={t("Ruang chat", "Chat rooms")}
        onClick={(e) => { if (e.target === e.currentTarget || (e.target as Element).closest("a")) dialog.current?.close(); }}>
        <div className="chat-list">{children}</div>
      </dialog>
    </>
  );
}

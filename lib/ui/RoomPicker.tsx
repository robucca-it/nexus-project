"use client";

import { useRef } from "react";
import { Icon } from "./Icon";
import { useT } from "./Lang";
import { unreadSum, useUnread } from "./ChatUnread";

// Pemilih ruang chat: tombol judul ruang (desktop) atau ikon saja (`compact`, HP) yang membuka daftar ruang tepat di bawahnya.
export function RoomPicker({ label, room, compact, children }: { label: string; room: string; compact?: boolean; children: React.ReactNode }) {
  const t = useT();
  const unread = unreadSum(useUnread().rooms, room);
  const dialog = useRef<HTMLDialogElement>(null);
  const open = (button: HTMLElement) => {
    const d = dialog.current;
    if (!d) return;
    const at = button.getBoundingClientRect();
    d.style.setProperty("--y", `${at.bottom - (window.visualViewport?.offsetTop ?? 0) + 8}px`);
    d.showModal();
    d.style.setProperty("--x", `${compact ? at.right - d.offsetWidth : at.left}px`); // ikon ada di kanan: rata kanan dengannya
  };
  return (
    <>
      <button type="button" className={compact ? "rooms-b ic" : "rooms-b"} aria-haspopup="dialog" onClick={(e) => open(e.currentTarget)}
        aria-label={`${label}, ${t("ganti ruang", "switch room")}${unread ? `, ${t(`${unread} pesan baru di ruang lain`, `${unread} new in other rooms`)}` : ""}`}>
        {compact ? <Icon name="chats" /> : <b>{label}</b>}
        {unread > 0 && <span className="badge">{unread > 99 ? "99+" : unread}</span>}
        {!compact && <Icon name="chevron" />}
      </button>
      {/* Tutup saat latar disentuh (target = dialog itu sendiri) atau saat sebuah ruang dipilih. */}
      <dialog ref={dialog} className="rooms" aria-label={t("Ruang chat", "Chat rooms")}
        onClick={(e) => { if (e.target === e.currentTarget || (e.target as Element).closest("a")) dialog.current?.close(); }}>
        <div className="chat-list">{children}</div>
      </dialog>
    </>
  );
}

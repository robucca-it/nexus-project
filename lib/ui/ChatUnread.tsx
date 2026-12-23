"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import type { RoomKey, Unread } from "../teamChat";
import { useT } from "./Lang";
import { plural } from "../i18n";

const EVERY = 15_000;

// Jumlah pesan chat belum dibaca per ruang: satu sumber untuk angka di menu, daftar ruang, dan pemilih ruang HP.
// Layout tidak dirender ulang saat pindah halaman, jadi angkanya diambil sendiri: berkala di halaman lain,
// dan di halaman chat lewat polling pesan (lib/ui/TeamChat.tsx) yang sekaligus menandai pesan sudah dibaca.
const Ctx = createContext<{ rooms: Unread; setRooms: (r: Unread) => void }>({ rooms: {}, setRooms: () => {} });

export const useUnread = () => useContext(Ctx);
export const unreadSum = (rooms: Unread, except?: string) => Object.entries(rooms).reduce((n, [key, x]) => n + (key === except ? 0 : x), 0);

export function UnreadProvider({ initial, children }: { initial: Unread; children: React.ReactNode }) {
  const [rooms, setRooms] = useState(initial);
  // Layout dirender ulang (mis. setelah menyimpan form): ikuti angka barunya.
  const stamp = JSON.stringify(initial);
  const [seen, setSeen] = useState(stamp);
  if (seen !== stamp) {
    setSeen(stamp);
    setRooms(initial);
  }

  const inChat = usePathname() === "/chat";
  useEffect(() => {
    if (inChat) return;
    const abort = new AbortController();
    const load = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch("/chat/belum-dibaca", { cache: "no-store", signal: abort.signal });
        if (r.ok) setRooms(((await r.json()) as { unread: Unread }).unread);
      } catch {
        // Jaringan putus sesaat atau pindah halaman: coba lagi di putaran berikutnya.
      }
    };
    void load();
    const timer = setInterval(load, EVERY);
    document.addEventListener("visibilitychange", load);
    return () => { abort.abort(); clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [inChat]);

  const value = useMemo(() => ({ rooms, setRooms }), [rooms]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Angka pesan baru satu ruang di daftar ruang. */
export function RoomBadge({ room }: { room: RoomKey }) {
  const t = useT();
  const n = useUnread().rooms[room] ?? 0;
  if (n === 0) return null;
  return <span className="badge" aria-label={t(`${n} pesan baru`, `${n} ${plural(n, "new message")}`)}>{n > 99 ? "99+" : n}</span>;
}

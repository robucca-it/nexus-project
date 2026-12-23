"use client";

import Link from "next/link";
import { Icon, type IconName } from "./Icon";
import { Empty } from "./Page";
import { Sheet } from "./Sheet";
import { useT } from "./Lang";
import { unreadSum, useUnread } from "./ChatUnread";

/** Lonceng di dashboard HP: hal yang menunggu orang ini. Angkanya sama dengan di halaman yang dituju. */
export function NotifSheet({ late, approvals }: { late: number; approvals: number }) {
  const t = useT();
  const unread = unreadSum(useUnread().rooms);
  const items: { href: string; icon: IconName; color: string; label: string; n: number }[] = [
    { href: "/tasks", icon: "clock", color: "#e0352b", label: t("Tugas Anda yang terlambat", "Your overdue tasks"), n: late },
    { href: "/chat", icon: "chat", color: "#28a745", label: t("Pesan belum dibaca", "Unread messages"), n: unread },
    { href: "/persetujuan", icon: "check", color: "#6d3df0", label: t("Usulan menunggu persetujuan", "Suggestions pending approval"), n: approvals },
  ].filter((it) => it.n > 0) as { href: string; icon: IconName; color: string; label: string; n: number }[];
  const total = late + unread + approvals;
  return (
    <Sheet className="bell" title={t("Notifikasi", "Notifications")} label={total ? t(`Notifikasi, ${total} menunggu`, `Notifications, ${total} pending`) : t("Notifikasi", "Notifications")}
      trigger={<><Icon name="bell" />{total > 0 && <span className="badge" aria-hidden="true">{total > 99 ? "99+" : total}</span>}</>}>
      {items.length === 0 ? <Empty title={t("Tidak ada yang menunggu Anda", "Nothing is waiting for you")} /> : (
        <ul className="sheet-l">
          {items.map((it) => (
            <li key={it.href}><Link href={it.href} style={{ "--c": it.color } as React.CSSProperties}><i className="chip-i"><Icon name={it.icon} /></i><b>{it.label}</b><span className="num">{it.n}</span><Icon name="chevron" /></Link></li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

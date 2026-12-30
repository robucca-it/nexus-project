"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "./Icon";
import { TabIcon, type TabIconName } from "./TabIcon";
import { useT } from "./Lang";
import { featureLink } from "../features";
import { useUnread, unreadSum } from "./ChatUnread";

export type NavItem = {
  href: string; label: string; icon: IconName; /** Ikon khusus tab bar HP. */ tab?: TabIconName; color: string; badge?: number;
  /** Pola tambahan (RegExp) yang juga menandai tautan ini aktif. */
  match?: string;
  /** Pola (RegExp) yang membuat tautan ini TIDAK aktif walau awalan alamatnya cocok. */
  unless?: string;
};

function isActive(path: string, it: NavItem) {
  if (it.unless && new RegExp(it.unless).test(path)) return false;
  if (it.match && new RegExp(it.match).test(path)) return true;
  return it.href === "/" ? path === "/" : path === it.href || path.startsWith(`${it.href}/`);
}

/** Penanda "sedang dibuka": tab yang disentuh langsung menyala tanpa menunggu server (lihat .pend di globals.css). */
function Pending() {
  return useLinkStatus().pending ? <i className="pend" aria-hidden="true" /> : null;
}

// Tautan navigasi dengan penanda halaman aktif (aria-current). Dipakai sidebar dan tab bar mobile.
// Di tab bar, menyentuh tab yang sedang terbuka menggulir halaman ke atas, seperti aplikasi HP.
export function NavLinks({ items, compact }: { items: NavItem[]; compact?: boolean }) {
  const t = useT();
  const path = usePathname() ?? "/";
  // Angka chat dibaca langsung dari sumbernya: layout tidak dirender ulang saat pindah halaman.
  const unread = unreadSum(useUnread().rooms);
  return items.map((item) => (item.href === "/chat" ? { ...item, badge: unread } : item)).map((it) => {
    const href = featureLink(it.href, path);
    // Tautan dengan pilihan proyek tidak dimuat lebih dulu: membukanya mengingat proyek itu.
    return <Link key={it.href} href={href} prefetch={href === it.href ? undefined : false} aria-current={isActive(path, it) ? "page" : undefined} title={t(it.label)} style={{ "--c": it.color } as React.CSSProperties}
      onClick={compact && path === it.href ? (e) => { e.preventDefault(); scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); } : undefined}>
      {it.tab ? <TabIcon name={it.tab} /> : <Icon name={it.icon} />}
      {compact && <Pending />}
      <span className={compact ? "sr" : "lbl"}>{t(it.label)}</span>
      {!!it.badge && <span className="badge" aria-label={`${it.badge} ${t("belum dibaca", "unread")}`}>{it.badge > 99 ? "99+" : it.badge}</span>}
    </Link>;
  });
}

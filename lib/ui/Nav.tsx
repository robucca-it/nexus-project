"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "./Icon";

export type NavItem = {
  href: string; label: string; short?: string; icon: IconName; color: string; badge?: number; badgeLabel?: string;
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

// Tautan navigasi dengan penanda halaman aktif (aria-current). Dipakai sidebar dan tab bar mobile.
export function NavLinks({ items, compact }: { items: NavItem[]; compact?: boolean }) {
  const path = usePathname();
  return items.map((it) => (
    <Link key={it.href} href={it.href} aria-current={isActive(path, it) ? "page" : undefined} title={it.label} style={{ "--c": it.color } as React.CSSProperties}>
      <Icon name={it.icon} />
      <span className="lbl">{compact ? (it.short ?? it.label) : it.label}</span>
      {!!it.badge && <span className="badge" aria-label={`${it.badge} ${it.badgeLabel ?? "belum dibaca"}`}>{it.badge > 99 ? "99+" : it.badge}</span>}
    </Link>
  ));
}

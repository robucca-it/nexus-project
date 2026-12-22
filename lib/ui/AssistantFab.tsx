"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./Icon";

// Tombol Sora di halaman tim. Konteks ikut halaman yang sedang dibuka:
// halaman proyek -> chat proyek itu, halaman brand -> chat brand itu, selain itu chat umum.
// Desktop: melayang di pojok, disembunyikan di halaman yang punya kolom tulis sendiri di bawah.
// HP: tombol bulat di sebelah tab bar (.dock), jadi tidak pernah menutupi isi dan selalu ada.
const NO_FLOAT = [/^\/asisten/, /^\/chat/, /^\/projects\/\d+\/(chat|moodboard|generate|model|tur)/];
const HIDE = [/\/tayang/, /\/cetak/];

export function AssistantFab() {
  const path = usePathname() ?? "/";
  if (HIDE.some((r) => r.test(path))) return null;
  const project = /^\/projects\/(\d+)/.exec(path);
  const brand = /^\/brands\/(\d+)/.exec(path);
  const href = project ? `/asisten?proyek=${project[1]}` : brand ? `/asisten?brand=${brand[1]}` : "/asisten";
  return (
    <Link href={href} className={`fab${NO_FLOAT.some((r) => r.test(path)) ? " m-only" : ""}`} aria-label="Buka Sora" title="Sora"
      aria-current={path.startsWith("/asisten") ? "page" : undefined}>
      <Icon name="sparkle" />
      <span>Sora</span>
    </Link>
  );
}

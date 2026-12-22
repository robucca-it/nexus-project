"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./Icon";
import { useT } from "./Lang";

// Tombol Asisten melayang di halaman tim. Konteks ikut halaman yang sedang dibuka:
// halaman proyek -> chat proyek itu, halaman brand -> chat brand itu, selain itu chat umum.
// Disembunyikan di halaman yang punya kolom tulis sendiri di bawah (chat) atau tampilan penuh.
const HIDE = [/^\/asisten/, /^\/chat/, /^\/projects\/\d+\/(chat|moodboard|generate|model|tur)/, /\/tayang/, /\/cetak/];

export function AssistantFab() {
  const t = useT();
  const path = usePathname() ?? "/";
  if (HIDE.some((r) => r.test(path))) return null;
  const project = /^\/projects\/(\d+)/.exec(path);
  const brand = /^\/brands\/(\d+)/.exec(path);
  const href = project ? `/asisten?proyek=${project[1]}` : brand ? `/asisten?brand=${brand[1]}` : "/asisten";
  return (
    <Link href={href} className="fab" aria-label={t("Buka Sora", "Open Sora")} title="Sora">
      <Icon name="sparkle" />
      <span>Sora</span>
    </Link>
  );
}

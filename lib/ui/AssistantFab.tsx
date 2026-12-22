"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { useT } from "./Lang";

// Tombol Asisten melayang di halaman tim. Konteks ikut halaman yang sedang dibuka:
// halaman proyek -> chat proyek itu, halaman brand -> chat brand itu, selain itu chat umum.
// Di HP tombol menghilang saat halaman mentok di bawah (.fab-end) supaya tidak menutupi isi terakhir.
// Disembunyikan di halaman yang punya kolom tulis sendiri di bawah (chat) atau tampilan penuh.
const HIDE = [/^\/asisten/, /^\/chat/, /^\/projects\/\d+\/(chat|moodboard|generate|model|tur)/, /\/tayang/, /\/cetak/];

/** True saat halaman sudah digulir sampai bawah dan isi terakhirnya ada di belakang tombol. */
function useAtEnd(path: string) {
  const [atEnd, setAtEnd] = useState(false);
  useEffect(() => {
    const check = () => {
      const fab = document.querySelector(".fab");
      const range = Math.max(0, document.documentElement.scrollHeight - innerHeight);
      if (!fab || range - scrollY > Math.min(48, range / 2)) return setAtEnd(false);
      const top = innerHeight - parseFloat(getComputedStyle(fab).bottom) - fab.clientHeight;
      setAtEnd([...(document.getElementById("main")?.children ?? [])].some((e) => e.getBoundingClientRect().bottom > top));
    };
    const size = new ResizeObserver(check); // juga jalan sekali saat mulai mengamati
    size.observe(document.body);
    addEventListener("scroll", check, { passive: true });
    addEventListener("resize", check);
    return () => { size.disconnect(); removeEventListener("scroll", check); removeEventListener("resize", check); };
  }, [path]);
  return atEnd;
}

export function AssistantFab() {
  const t = useT();
  const path = usePathname() ?? "/";
  const atEnd = useAtEnd(path);
  if (HIDE.some((r) => r.test(path))) return null;
  const project = /^\/projects\/(\d+)/.exec(path);
  const brand = /^\/brands\/(\d+)/.exec(path);
  const href = project ? `/asisten?proyek=${project[1]}` : brand ? `/asisten?brand=${brand[1]}` : "/asisten";
  return (
    <Link href={href} className={`fab${atEnd ? " fab-end" : ""}`} aria-label={t("Buka Sora", "Open Sora")} title="Sora">
      <Icon name="sparkle" />
      <span>Sora</span>
    </Link>
  );
}

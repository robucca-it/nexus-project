"use client";

import Link from "next/link";
import { Icon, type IconName } from "./Icon";
import { Sheet } from "./Sheet";
import { useT } from "./Lang";
import { m } from "../i18n";

const ITEMS: { href: string; label: string; icon: IconName; color: string }[] = [
  { href: "/tasks#todo", label: m("Tugas pribadi", "Personal task"), icon: "tasks", color: "#28a745" },
  { href: "/projects?baru=1#baru", label: m("Proyek", "Project"), icon: "projects", color: "#ff9500" },
  { href: "/leads?baru=1#baru", label: m("Prospek", "Lead"), icon: "leads", color: "#5856d6" },
  { href: "/invoice/baru", label: m("Invoice", "Invoice"), icon: "receipt", color: "#ff2d55" },
  { href: "/petty-cash?baru=1#baru", label: m("Pengeluaran kas kecil", "Petty cash expense"), icon: "wallet", color: "#00a59d" },
];

/** Tombol + di tengah tab bar HP: jalan pintas ke formulir "baru" yang sudah ada. */
export function CreateSheet({ invoice }: { invoice: boolean }) {
  const t = useT();
  return (
    <Sheet className="tab-add" label={t("Buat baru", "Create new")} title={t("Buat baru", "Create new")} trigger={<Icon name="plus" />}>
      <ul className="sheet-l">
        {ITEMS.filter((it) => invoice || it.href !== "/invoice/baru").map((it) => (
          <li key={it.href}><Link href={it.href} style={{ "--c": it.color } as React.CSSProperties}><i className="chip-i"><Icon name={it.icon} /></i><b>{t(it.label)}</b><Icon name="chevron" /></Link></li>
        ))}
      </ul>
    </Sheet>
  );
}

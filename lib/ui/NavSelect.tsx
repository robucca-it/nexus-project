"use client";

import { useOptimistic, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "./Icon";

/** Filter berupa daftar pilihan bawaan HP; tiap pilihan membuka alamatnya tanpa menggeser halaman.
 * Tanpa `icon` tampil di HP saja, kecuali `className` diganti.
 * `icon` = tombol ikon di semua ukuran layar; `active` = pilihan bukan bawaan, ikonnya disorot. */
export function NavSelect({ label, value, options, icon, active, className = "nsel m-only" }: { label: string; value: string; options: { href: string; label: string }[]; icon?: IconName; active?: boolean; className?: string }) {
  const router = useRouter();
  const [, start] = useTransition();
  const [shown, setShown] = useOptimistic(value);
  const select = (
    <select className={icon ? undefined : className} aria-label={label} value={shown}
      onChange={(e) => { const href = e.target.value; start(() => { setShown(href); router.replace(href, { scroll: false }); }); }}>
      {options.map((o) => <option key={o.href} value={o.href}>{o.label}</option>)}
    </select>
  );
  return icon ? <label className={active ? "icsel on" : "icsel"} title={label}><Icon name={icon} />{select}</label> : select;
}

"use client";

import { useOptimistic, useTransition } from "react";
import { useRouter } from "next/navigation";

/** Filter berupa daftar pilihan bawaan HP; tiap pilihan membuka alamatnya tanpa menggeser halaman. */
export function NavSelect({ label, value, options }: { label: string; value: string; options: { href: string; label: string }[] }) {
  const router = useRouter();
  const [, start] = useTransition();
  const [shown, setShown] = useOptimistic(value);
  return (
    <select className="nsel m-only" aria-label={label} value={shown}
      onChange={(e) => { const href = e.target.value; start(() => { setShown(href); router.replace(href, { scroll: false }); }); }}>
      {options.map((o) => <option key={o.href} value={o.href}>{o.label}</option>)}
    </select>
  );
}

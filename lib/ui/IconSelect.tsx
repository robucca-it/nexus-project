"use client";

import { useState } from "react";
import { Icon, type IconName } from "./Icon";

/**
 * Pilihan sebagai satu tombol ikon: <select> asli transparan di atas ikon, jadi daftar yang terbuka
 * tetap bawaan browser/HP dan nilainya ikut terkirim bersama form. Nilai aktif tampil di tooltip.
 */
export function IconSelect({ name, options, defaultValue, icon, label }: { name: string; options: string[]; defaultValue: string; icon: IconName; label: string }) {
  const [v, setV] = useState(defaultValue);
  return (
    <label className="icsel" title={`${label}: ${v}`}>
      <Icon name={icon} />
      <select name={name} value={v} aria-label={label} onChange={(e) => setV(e.target.value)}>
        {options.map((o) => <option key={o}>{o}</option>)}
      </select>
    </label>
  );
}

"use client";

import { useState } from "react";
import { Icon, type IconName } from "./Icon";
import { useT } from "./Lang";

export type IconOption = string | { value: string; label: string; group?: string };

const val = (o: IconOption) => (typeof o === "string" ? o : o.value);
const lab = (o: IconOption) => (typeof o === "string" ? o : o.label);
const grp = (o: IconOption) => (typeof o === "string" ? undefined : o.group);

/**
 * Pilihan sebagai satu tombol ikon: <select> asli transparan di atas ikon, jadi daftar yang terbuka
 * tetap bawaan browser/HP dan nilainya ikut terkirim bersama form. Nilai aktif tampil di tooltip.
 * `row`: baris di dalam ToolMenu, dengan nama pilihan dan nilai aktif terlihat.
 * Opsi boleh berkelompok (optgroup) dan boleh punya placeholder wajib-pilih.
 */
export function IconSelect({ name, options, defaultValue, icon, label, placeholder, required, onChange, row }: {
  name: string; options: IconOption[]; defaultValue: string; icon: IconName; label: string;
  placeholder?: string; required?: boolean; onChange?: (v: string) => void; row?: boolean;
}) {
  const t = useT();
  const [v, setV] = useState(defaultValue);
  const cur = options.find((o) => val(o) === v);
  const groups = [...new Set(options.map(grp))];
  const opt = (o: IconOption) => <option key={val(o)} value={val(o)}>{t(lab(o))}</option>;
  return (
    <label className={row ? "tm-row" : `icsel${v ? "" : " empty"}`} title={`${label}: ${cur ? t(lab(cur)) : placeholder ?? "-"}`}>
      <Icon name={icon} />
      {row && <><span>{label}</span><span className="tm-v">{cur ? t(lab(cur)) : placeholder ?? "-"}</span></>}
      <select name={name} value={v} aria-label={label} required={required}
        onChange={(e) => { setV(e.target.value); onChange?.(e.target.value); }}>
        {placeholder !== undefined && <option value="" disabled>{placeholder}</option>}
        {groups.length > 1 || groups[0] !== undefined
          ? groups.map((g) => <optgroup key={g ?? "-"} label={t(g ?? "")}>{options.filter((o) => grp(o) === g).map(opt)}</optgroup>)
          : options.map(opt)}
      </select>
    </label>
  );
}

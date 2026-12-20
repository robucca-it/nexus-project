"use client";

import { useRouter } from "next/navigation";

export type ProjectOption = { value: string; label: string; href: string; group?: string };

/** Pemilih proyek di halaman fitur; berpindah lewat /fitur/<divisi>/<fitur>?p=… */
export function ProjectSelect({ current, options }: { current: string; options: ProjectOption[] }) {
  const router = useRouter();
  const groups = [...new Set(options.map((o) => o.group))];
  const item = (o: ProjectOption) => <option key={o.value} value={o.value}>{o.label}</option>;
  return (
    <label className="psel">
      <span className="sr">Proyek</span>
      <select value={current} aria-label="Ganti proyek"
        onChange={(e) => { const o = options.find((x) => x.value === e.target.value); if (o) router.push(o.href); }}>
        {groups.length > 1
          ? groups.map((g) => <optgroup key={g} label={g}>{options.filter((o) => o.group === g).map(item)}</optgroup>)
          : options.map(item)}
      </select>
    </label>
  );
}

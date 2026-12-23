"use client";

import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { useT } from "./Lang";

export type ProjectOption = { value: string; label: string; href: string; group?: string };

/**
 * Pemilih proyek di halaman fitur; berpindah lewat /fitur/<divisi>/<fitur>?p=…
 * `icon`: tampil sebagai satu tombol ikon (di HP). `label` = nama pilihannya, bawaannya proyek. <select> asli tetap ada, transparan di atas
 * ikon, jadi daftar yang terbuka tetap daftar bawaan browser/HP.
 */
export function ProjectSelect({ current, options, icon, label }: { current: string; options: ProjectOption[]; icon?: boolean; label?: string }) {
  const t = useT();
  const router = useRouter();
  const name = label ?? t("Proyek", "Project");
  const groups = [...new Set(options.map((o) => o.group))];
  const item = (o: ProjectOption) => <option key={o.value} value={o.value}>{t(o.label)}</option>;
  return (
    <label className={icon ? "psel psel-ic" : "psel"} title={icon ? `${name}: ${t(options.find((o) => o.value === current)?.label ?? "")}` : undefined}>
      <span className="sr">{name}</span>
      {icon && <Icon name="projects" />}
      <select value={current} aria-label={label ?? t("Ganti proyek", "Switch project")}
        onChange={(e) => { const o = options.find((x) => x.value === e.target.value); if (o) router.push(o.href); }}>
        {groups.length > 1
          ? groups.map((g) => { const list = options.filter((o) => o.group === g).map(item); return g ? <optgroup key={g} label={g}>{list}</optgroup> : list; })
          : options.map(item)}
      </select>
    </label>
  );
}

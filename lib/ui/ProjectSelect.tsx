"use client";

import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { useT } from "./Lang";

export type ProjectOption = { value: string; label: string; href: string; group?: string };

/**
 * Pemilih proyek di halaman fitur; berpindah lewat /fitur/<divisi>/<fitur>?p=…
 * `icon`: tampil sebagai satu tombol ikon (ruang chat). <select> asli tetap ada, transparan di atas
 * ikon, jadi daftar yang terbuka tetap daftar bawaan browser/HP.
 */
export function ProjectSelect({ current, options, icon }: { current: string; options: ProjectOption[]; icon?: boolean }) {
  const t = useT();
  const router = useRouter();
  const groups = [...new Set(options.map((o) => o.group))];
  const item = (o: ProjectOption) => <option key={o.value} value={o.value}>{t(o.label)}</option>;
  return (
    <label className={icon ? "psel psel-ic" : "psel"} title={icon ? t(`Proyek: ${options.find((o) => o.value === current)?.label ?? ""}`, `Project: ${options.find((o) => o.value === current)?.label ?? ""}`) : undefined}>
      <span className="sr">{t("Proyek", "Project")}</span>
      {icon && <Icon name="projects" />}
      <select value={current} aria-label={t("Ganti proyek", "Switch project")}
        onChange={(e) => { const o = options.find((x) => x.value === e.target.value); if (o) router.push(o.href); }}>
        {groups.length > 1
          ? groups.map((g) => <optgroup key={g} label={g}>{options.filter((o) => o.group === g).map(item)}</optgroup>)
          : options.map(item)}
      </select>
    </label>
  );
}

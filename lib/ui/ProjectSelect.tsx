"use client";

import { useRouter } from "next/navigation";

/** Pemilih proyek di kepala halaman fitur; berpindah lewat /fitur/<divisi>/<fitur>?p=… */
export function ProjectSelect({ base, current, options }: { base: string; current: number; options: { value: string; label: string }[] }) {
  const router = useRouter();
  return (
    <label className="psel">
      <span className="sr">Proyek</span>
      <select value={String(current)} onChange={(e) => router.push(`${base}?p=${encodeURIComponent(e.target.value)}`)} aria-label="Ganti proyek">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

import type { Agency } from "@/lib/config";
import { LOGOS } from "@/lib/logo";

/** Logo divisi; bawaannya "D.", logo aplikasi, yang mengikuti warna teks. Tanpa label = hiasan. */
export function Logo({ agency = "NRT", className, label }: { agency?: Agency; className?: string; label?: string }) {
  const { w, h, parts } = LOGOS[agency];
  return (
    <svg className={className} viewBox={`0 0 ${w} ${h}`} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      {parts.map((p) => <path key={p.d} fillRule="evenodd" fill={p.color ?? "currentColor"} d={p.d} />)}
    </svg>
  );
}

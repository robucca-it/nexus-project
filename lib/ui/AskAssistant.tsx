import Link from "next/link";
import { Icon } from "./Icon";

// Pengganti tombol AI lama: buka Asisten di chat proyek dengan pertanyaan yang sudah terisi.
// Asisten menyiapkan kartu draf; draf baru dibuat setelah orang menekan Jalankan.
export function askHref(projectId: number, text: string): string {
  return `/asisten?proyek=${projectId}&tanya=${encodeURIComponent(text)}`;
}

// `icon`: tombol hanya ikon; teksnya muncul melebar saat kursor diarahkan (atau saat fokus keyboard).
export function AskAssistant({ projectId, text, children, className = "ai small", icon }: {
  projectId: number; text: string; children: React.ReactNode; className?: string; icon?: boolean;
}) {
  if (icon) return <Link className={`btn ${className} icx`} href={askHref(projectId, text)}><Icon name="sparkle" /><span className="icx-t">{children}</span></Link>;
  return <Link className={`btn ${className}`} href={askHref(projectId, text)}><Icon name="sparkle" />{children}</Link>;
}

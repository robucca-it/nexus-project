import Link from "next/link";
import { Icon } from "./Icon";

// Pengganti tombol AI lama: buka Asisten di chat proyek dengan pertanyaan yang sudah terisi.
// Asisten menyiapkan kartu draf; draf baru dibuat setelah orang menekan Jalankan.
export function askHref(projectId: number, text: string): string {
  return `/asisten?proyek=${projectId}&tanya=${encodeURIComponent(text)}`;
}

export function AskAssistant({ projectId, text, children, className = "ai small" }: {
  projectId: number; text: string; children: React.ReactNode; className?: string;
}) {
  return <Link className={`btn ${className}`} href={askHref(projectId, text)}><Icon name="sparkle" />{children}</Link>;
}

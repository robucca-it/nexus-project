import { redirect } from "next/navigation";
import type { SearchParams } from "@/lib/ui/Flash";

// Asisten proyek sudah pindah ke Asisten tunggal (/asisten). Tautan lama tetap jalan:
// ?c=ID membuka chat itu, tanpa ?c membuka chat baru dengan konteks proyek ini.
export default async function OldAssistantPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const id = (await params).id;
  const c = (await searchParams).c;
  if (typeof c === "string" && /^\d{1,9}$/.test(c)) redirect(`/asisten?c=${c}`);
  redirect(/^\d{1,9}$/.test(id) ? `/asisten?proyek=${id}` : "/asisten");
}

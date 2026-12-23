import type { Metadata } from "next";
import type { ReactNode } from "react";
import { LangToggle } from "@/lib/ui/Lang";

// Halaman klien bukan bagian aplikasi tim: tidak menawarkan pemasangan Back Office.
export const metadata: Metadata = { manifest: null, appleWebApp: null };

/** Halaman klien (tanpa login): hanya menambah tombol ganti bahasa. */
export default function ReviewLayout({ children }: { children: ReactNode }) {
  return <><div className="rv-lang noprint"><LangToggle /></div>{children}</>;
}

"use client";

// Mencetak halaman lewat dialog cetak browser (yang juga bisa menyimpan sebagai PDF).
export function PrintButton({ children }: { children: React.ReactNode }) {
  return <button type="button" className="small" onClick={() => window.print()}>{children}</button>;
}

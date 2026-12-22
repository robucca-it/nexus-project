"use client";

// Mencetak halaman lewat dialog cetak browser (yang juga bisa menyimpan sebagai PDF).
export function PrintButton({ children, ghost = false }: { children: React.ReactNode; ghost?: boolean }) {
  return <button type="button" className={ghost ? "ghost small" : "small"} onClick={() => window.print()}>{children}</button>;
}

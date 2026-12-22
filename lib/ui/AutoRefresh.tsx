"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Muat ulang data halaman tiap `ms` milidetik selama komponen tampil (mis. menunggu QR di-scan). */
export function AutoRefresh({ ms }: { ms: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, ms);
    return () => clearInterval(t);
  }, [router, ms]);
  return null;
}

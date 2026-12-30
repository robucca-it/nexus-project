"use client";

import { useState } from "react";
import { useT } from "./Lang";
import { Toast } from "./Toast";

/** Tombol "Unduh SVG" di pratinjau gambar. SVG dibuat server beberapa detik, jadi diambil lewat fetch supaya proses dan kegagalannya terlihat. */
export function SvgDownload({ fileId }: { fileId: number }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(`/files/${fileId}/svg`);
      if (!r.ok) {
        // Hanya pesan dari rute ini yang ditampilkan, bukan halaman galat milik proxy.
        const own = r.headers.get("content-type")?.startsWith("text/plain");
        setError((own && (await r.text())) || t("SVG gagal dibuat. Coba lagi.", "The SVG could not be created. Try again."));
        return;
      }
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(r.headers.get("content-disposition") ?? "")?.[1] ?? "gambar.svg");
      a.click();
      // Safari membaca blob setelah klik selesai; alamatnya baru dilepas belakangan.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setError(t("Koneksi terputus. Coba lagi.", "The connection was lost. Try again."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" className="small" onClick={download} disabled={busy} aria-busy={busy}>
        {busy && <span className="spin" aria-hidden="true" />}{busy ? t("Membuat SVG…", "Creating SVG…") : t("Unduh SVG", "Download SVG")}
      </button>
      {error && <Toast onClose={() => setError(null)}>{error}</Toast>}
    </>
  );
}

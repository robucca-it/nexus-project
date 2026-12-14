import type { Metadata } from "next";
import { db } from "@/lib/db";
import { findSharedTour } from "@/lib/tour";
import { PanoViewer } from "@/lib/ui/PanoViewer";

// Halaman untuk KLIEN: tanpa login, tanpa navigasi internal. Hanya panorama tur satu proyek.

export const metadata: Metadata = { title: "Tur 360", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function SharedTourPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = findSharedTour(db(), token);
  if (!t) {
    return (
      <div className="review">
        <div className="panel">
          <h1>Link tidak berlaku</h1>
          <p>Link ini sudah kedaluwarsa atau dicabut. Minta link baru ke tim WP Build.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="review wide">
      <p className="muted">WP Build · tur 360</p>
      <h1>{t.client} · {t.title}</h1>
      <div className="panel">
        {t.scenes.length === 0
          ? <p style={{ margin: 0 }}>Belum ada panorama yang bisa ditampilkan. Tim WP Build sedang menyiapkannya.</p>
          : <PanoViewer scenes={t.scenes.map((s) => ({ id: s.id, title: s.title, src: `/review/tur/${token}/berkas/${s.id}` }))} />}
      </div>
    </div>
  );
}

import type { Metadata } from "next";
import { db } from "@/lib/db";
import { findSharedTour } from "@/lib/tour";
import { PanoViewer } from "@/lib/ui/PanoViewer";
import { getT } from "@/lib/i18nServer";

// Halaman untuk KLIEN: tanpa login, tanpa navigasi internal. Hanya panorama tur satu proyek.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Tur virtual 360°", "360° virtual tour"), robots: { index: false, follow: false } };
}
export const dynamic = "force-dynamic";

export default async function SharedTourPage({ params }: { params: Promise<{ token: string }> }) {
  const t = await getT();
  const { token } = await params;
  const tour = findSharedTour(db(), token);
  if (!tour) {
    return (
      <div className="review">
        <div className="panel">
          <h1>{t("Tautan ini sudah tidak aktif", "This link is no longer active")}</h1>
          <p>{t("Silakan minta tautan baru kepada tim WP Build.", "Please request a new link from the WP Build team.")}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="review wide">
      <p className="muted">{t("WP Build · tur virtual 360°", "WP Build · 360° virtual tour")}</p>
      <h1>{tour.client} · {tour.title}</h1>
      <div className="panel">
        {tour.scenes.length === 0
          ? <p style={{ margin: 0 }}>{t("Panorama sedang disiapkan.", "The panoramas are being prepared.")}</p>
          : <PanoViewer scenes={tour.scenes.map((s) => ({ id: s.id, title: s.title, src: `/review/tur/${token}/berkas/${s.id}` }))} />}
      </div>
    </div>
  );
}

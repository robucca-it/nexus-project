import type { Metadata } from "next";
import { db } from "@/lib/db";
import { MODEL_AUTOLOAD_BYTES } from "@/lib/model3d";
import { readModelEdits } from "@/lib/modelEdits";
import { objectBytes, readModelObjects } from "@/lib/modelObjects";
import { findSharedModel } from "@/lib/modelShare";
import { ClientView } from "@/lib/ui/ClientView";
import { ModelViewer } from "@/lib/ui/ModelViewer";
import { getT } from "@/lib/i18nServer";

// Halaman untuk KLIEN: tanpa login, tanpa navigasi internal. Hanya satu model, hanya melihat.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Model 3D", "3D model"), robots: { index: false, follow: false } };
}
export const dynamic = "force-dynamic";

export default async function SharedModelPage({ params }: { params: Promise<{ token: string }> }) {
  const t = await getT();
  const { token } = await params;
  const conn = db();
  const model = findSharedModel(conn, token);
  if (!model) {
    return (
      <div className="review">
        <div className="panel">
          <h1>{t("Tautan ini sudah tidak aktif", "This link is no longer active")}</h1>
          <p>{t("Silakan minta tautan baru kepada tim WP Build.", "Please request a new link from the WP Build team.")}</p>
        </div>
      </div>
    );
  }
  // Benda yang filenya sama memakai alamat yang sama, supaya klien mengunduhnya sekali saja.
  const objects = readModelObjects(conn, model.file_id), extra = objectBytes(conn, model.file_id);
  return (
    <ClientView title={t("WP Build · model 3D", "WP Build · 3D model")}>
      <ModelViewer src={`/review/model/${token}/berkas`} name={model.title} bytes={model.size_bytes} extra={extra} auto={model.size_bytes + extra <= MODEL_AUTOLOAD_BYTES} edits={readModelEdits(conn, model.file_id)}
        objects={objects.map(({ source, ...o }) => ({ ...o, src: `/review/model/${token}/berkas?b=${objects.find((x) => x.source === source)!.id}` }))} />
    </ClientView>
  );
}

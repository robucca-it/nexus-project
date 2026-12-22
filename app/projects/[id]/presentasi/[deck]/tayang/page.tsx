import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { getDeck } from "@/lib/decks";
import { objectStore } from "@/lib/storage";
import { DeckPlayer } from "@/lib/ui/DeckPlayer";
import { PageHeader } from "@/lib/ui/Page";
import { getT } from "@/lib/i18nServer";

// Mode tayang dan cetak. Navigasi aplikasi dan kepala halaman disembunyikan saat dicetak
// (aturan @media print di globals.css), jadi PDF hanya berisi slide.
export default async function DeckShowPage({ params }: { params: Promise<{ id: string; deck: string }> }) {
  const t = await getT();
  const user = await requireUser();
  const { id, deck: deckParam } = await params;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.agency, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as { id: number; agency: string; title: string; client: string } | undefined;
  if (!p || !canAccess(user, p.agency)) notFound();
  const deck = /^\d{1,12}$/.test(deckParam) ? getDeck(conn, p.id, Number(deckParam)) : null;
  if (!deck) notFound();
  const storageOn = objectStore() !== null;

  return (
    <>
      <div className="noprint">
        <PageHeader back={{ href: `/projects/${p.id}/presentasi/${deck.id}`, label: t("Ubah presentasi", "Edit presentation") }} title={deck.title} />
      </div>
      <DeckPlayer footer={`${p.client} · ${p.title}`}
        slides={deck.slides.map((s) => ({ id: s.id, title: s.title, body: s.body, src: storageOn && s.file_id ? `/files/${s.file_id}` : null }))} />
    </>
  );
}

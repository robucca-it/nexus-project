import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { listDecks } from "@/lib/decks";
import { fmtDate } from "@/lib/util";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { aiDeck, newDeck } from "./actions";

export default async function DecksPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id } = await params;
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number(id)) as { id: number; code: string; agency: string; title: string; client: string } | undefined;
  if (!p || !canAccess(user, p.agency)) notFound();
  const decks = listDecks(conn, p.id);

  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title="Presentasi"
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>}>
        <form action={aiDeck}>
          <input type="hidden" name="project_id" value={p.id} />
          <Submit className="ai small" pendingText="AI menyusun kerangka"><Icon name="sparkle" />Susun kerangka dengan AI</Submit>
        </form>
      </PageHeader>
      <Flash searchParams={searchParams} />

      <div className="panel">
        <div className="ph2"><h2>Presentasi proyek</h2>{decks.length > 0 && <span className="muted num">{decks.length} presentasi</span>}</div>
        <form action={newDeck} className="row deck-new">
          <input type="hidden" name="project_id" value={p.id} />
          <input name="title" required maxLength={120} placeholder="Judul presentasi baru, mis. Presentasi konsep" aria-label="Judul presentasi baru" />
          <Submit pendingText="Membuat"><Icon name="plus" />Buat presentasi</Submit>
        </form>
        {decks.length === 0 ? (
          <Empty title="Belum ada presentasi">Buat presentasi kosong lalu isi slidenya, atau minta AI menyusun kerangka dari scope dan catatan proyek. Kerangka dari AI hanya draf teks: tim yang memeriksa, melengkapi, dan memasang gambarnya.</Empty>
        ) : (
          <ul className="deck-list">
            {decks.map((d) => (
              <li key={d.id}>
                <Link href={`/projects/${p.id}/presentasi/${d.id}`}>{d.title}</Link>
                {d.ai_generated === 1 && <span className="tag ai">draf AI</span>}
                <span className="muted num">{d.slides} slide · diubah {fmtDate(d.updated_at.slice(0, 10), true)}{d.creator ? ` · ${d.creator}` : ""}</span>
                <Link className="btn ghost small" href={`/projects/${p.id}/presentasi/${d.id}/tayang`}>Tayangkan</Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

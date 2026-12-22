import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { listDecks } from "@/lib/decks";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { AskAssistant } from "@/lib/ui/AskAssistant";
import { newDeck } from "./actions";
import { getT } from "@/lib/i18nServer";

export default async function DecksPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const t = await getT();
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
      <PageHeader wide back={{ href: `/projects/${p.id}`, label: p.title }} title={t("Presentasi", "Presentations")}
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>}>
        <AskAssistant projectId={p.id} text={t("Susun kerangka presentasi untuk proyek ini.", "Draft a presentation outline for this project.")}>{t("Susun kerangka dengan AI", "Draft outline with AI")}</AskAssistant>
      </PageHeader>
      <Flash searchParams={searchParams} />

      <div className="panel">
        <div className="ph2"><h2>{t("Presentasi", "Presentations")}</h2>{decks.length > 0 && <span className="muted num">{decks.length}{t(" presentasi", decks.length === 1 ? " presentation" : " presentations")}</span>}</div>
        <form action={newDeck} className="row deck-new">
          <input type="hidden" name="project_id" value={p.id} />
          <input name="title" required maxLength={120} placeholder={t("Judul presentasi", "Presentation title")} aria-label={t("Judul presentasi baru", "New presentation title")} />
          <Submit pendingText={t("Membuat…", "Creating…")}><Icon name="plus" />{t("Buat presentasi", "Create presentation")}</Submit>
        </form>
        {decks.length === 0 ? (
          <Empty title={t("Belum ada presentasi", "No presentations yet")} />
        ) : (
          <ul className="deck-list">
            {decks.map((d) => (
              <li key={d.id}>
                <Link href={`/projects/${p.id}/presentasi/${d.id}`}>{d.title}</Link>
                {d.ai_generated === 1 && <span className="tag ai">{t("draf AI", "AI draft")}</span>}
                <span className="muted num">{d.slides}{t(" slide · diperbarui ", d.slides === 1 ? " slide · updated " : " slides · updated ")}{t.date(d.updated_at.slice(0, 10), true)}{d.creator ? ` · ${d.creator}` : ""}</span>
                <Link className="btn ghost small" href={`/projects/${p.id}/presentasi/${d.id}/tayang`}>{t("Mulai", "Play")}</Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

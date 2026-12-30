import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { myPending, pendingFor, recentFor } from "@/lib/assistantChanges";
import { changeCard } from "@/lib/ui/changeCard";
import { ChangeCards } from "@/lib/ui/ChangeCards";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { PageHeader } from "@/lib/ui/Page";
import { brandQueue } from "@/lib/brands";
import { Submit } from "@/lib/ui/Submit";
import { approveAllAction } from "../brands/actions";
import { PendingList } from "../brands/ui";
import { cancelChangeAction, approveChangeAction, rejectChangeAction } from "../asisten/actions";
import { getT, pageTitle } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

export const generateMetadata = pageTitle(m("Persetujuan", "Approvals"));

// Satu antrean untuk semua yang butuh persetujuan: usulan perubahan dari Sora dan kartu brand.
// Tidak ada di menu; dibuka dari Dashboard, lonceng HP, halaman brand, dan tautan di chat.
// Admin melihat usulan divisinya (super admin: semua); setiap orang melihat usulannya sendiri dan
// to-do pribadinya. Kartu brand usulan staf tampil tanpa tombol.
export default async function ApprovalsPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const conn = db();
  const pending = user.role === "admin" ? pendingFor(conn, user) : myPending(conn, user);
  const mine = user.role === "admin" ? myPending(conn, user).filter((c) => !pending.some((p) => p.id === c.id)) : [];
  const recent = recentFor(conn, user);
  const cards = brandQueue(conn, user);
  return (
    <>
      <PageHeader title={t("Persetujuan", "Approvals")} icon="check" color="#34c759" />
      <Flash searchParams={searchParams} />
      {cards.length > 0 && (
        <section className="panel">
          <div className="ph2">
            <h2>{t("Kartu brand", "Brand cards")}</h2>
            {user.role === "admin" && cards.length > 1 && (
              <form action={approveAllAction}>
                {cards.map((c) => <input key={c.id} type="hidden" name="revision_id" value={c.id} />)}
                <Submit className="small" pendingText={t("Menyetujui…", "Approving…")}>{t("Setujui semua", "Approve all")}</Submit>
              </form>
            )}
          </div>
          <PendingList items={cards} canDecide={user.role === "admin"} />
        </section>
      )}
      {(pending.length > 0 || cards.length === 0) && (
        <section className="panel">
          <h2>{user.role === "admin" ? t("Usulan Sora", "Suggestions from Sora") : t("Usulan Anda yang menunggu persetujuan", "Your pending suggestions")}</h2>
          {pending.length ? <ChangeCards cards={pending.map((c) => changeCard(user, c))} approve={approveChangeAction} reject={rejectChangeAction} cancel={cancelChangeAction} back="persetujuan" /> : <p className="muted">{t("Tidak ada usulan yang menunggu persetujuan.", "No suggestions pending approval.")}</p>}
        </section>
      )}
      {mine.length > 0 && (
        <section className="panel">
          <h2>{t("Usulan Anda di divisi lain", "Your suggestions in other divisions")}</h2>
          <ChangeCards cards={mine.map((c) => changeCard(user, c))} approve={approveChangeAction} reject={rejectChangeAction} cancel={cancelChangeAction} back="persetujuan" />
        </section>
      )}
      <section className="panel">
        <h2>{t("Riwayat", "History")}</h2>
        {recent.length ? <ChangeCards cards={recent.map((c) => changeCard(user, c))} approve={approveChangeAction} reject={rejectChangeAction} cancel={cancelChangeAction} back="persetujuan" /> : <p className="muted">{t("Belum ada riwayat.", "No history yet.")}</p>}
      </section>
    </>
  );
}

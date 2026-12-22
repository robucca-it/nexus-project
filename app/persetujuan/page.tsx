import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { myPending, pendingFor, recentFor } from "@/lib/assistantChanges";
import { changeCard } from "@/lib/ui/changeCard";
import { ChangeCards } from "@/lib/ui/ChangeCards";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { PageHeader } from "@/lib/ui/Page";
import { brandQueue } from "@/lib/brands";
import { PendingList } from "../brands/ui";
import { cancelChangeAction, approveChangeAction, rejectChangeAction } from "../asisten/actions";

export const metadata = { title: "Persetujuan · Narta Dev" };

// Satu antrean untuk semua yang butuh persetujuan: usulan perubahan dari Sora dan kartu brand.
// Admin melihat usulan divisinya (super admin: semua); setiap orang melihat usulannya sendiri dan
// to-do pribadinya. Kartu brand usulan staf tampil tanpa tombol.
export default async function ApprovalsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const conn = db();
  const pending = user.role === "admin" ? pendingFor(conn, user) : myPending(conn, user);
  const mine = user.role === "admin" ? myPending(conn, user).filter((c) => !pending.some((p) => p.id === c.id)) : [];
  const recent = recentFor(conn, user);
  const cards = brandQueue(conn, user);
  const total = pending.length + cards.length;
  return (
    <>
      <PageHeader title="Persetujuan" icon="check" color="#34c759" sub={total ? `${total} menunggu` : undefined} />
      <Flash searchParams={searchParams} />
      {cards.length > 0 && (
        <section className="panel">
          <h2>Kartu brand</h2>
          <PendingList items={cards} canDecide={user.role === "admin"} from="persetujuan" />
        </section>
      )}
      {(pending.length > 0 || cards.length === 0) && (
        <section className="panel">
          <h2>{user.role === "admin" ? "Usulan Sora" : "Usulanmu yang menunggu"}</h2>
          {pending.length ? <ChangeCards cards={pending.map((c) => changeCard(user, c))} approve={approveChangeAction} reject={rejectChangeAction} cancel={cancelChangeAction} back="persetujuan" /> : <p className="muted">Nggak ada usulan yang menunggu.</p>}
        </section>
      )}
      {mine.length > 0 && (
        <section className="panel">
          <h2>Usulanmu di divisi lain</h2>
          <ChangeCards cards={mine.map((c) => changeCard(user, c))} approve={approveChangeAction} reject={rejectChangeAction} cancel={cancelChangeAction} back="persetujuan" />
        </section>
      )}
      <section className="panel">
        <h2>Riwayat</h2>
        {recent.length ? <ChangeCards cards={recent.map((c) => changeCard(user, c))} approve={approveChangeAction} reject={rejectChangeAction} cancel={cancelChangeAction} back="persetujuan" /> : <p className="muted">Belum ada.</p>}
      </section>
    </>
  );
}

import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { getPettyEntry, mayEditPetty } from "@/lib/pettyCash";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { todayWIB } from "@/lib/util";
import { deletePettyAction, updatePettyAction } from "../actions";
import { PettyFields, projectOptions } from "../fields";

export const metadata = { title: "Edit petty cash · Narta Dev" };

export default async function EditPettyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const conn = db();
  const e = getPettyEntry(conn, Number((await params).id));
  if (!e || !canAccess(user, e.agency) || !mayEditPetty(user, e)) notFound();
  return (
    <>
      <PageHeader back={{ href: `/petty-cash?bulan=${e.entry_date.slice(0, 7)}`, label: "Petty cash" }} title="Edit catatan" sub={e.creator ? `Dicatat ${e.creator}` : undefined} />
      <Flash searchParams={searchParams} />
      <form className="panel" action={updatePettyAction} key={`${e.entry_date}|${e.kind}|${e.amount}|${e.category}|${e.project_id}`}>
        <input type="hidden" name="id" value={e.id} />
        <PettyFields e={e} today={todayWIB()} projects={projectOptions(conn, e.agency)} n="e" />
        <div className="actions">
          <Submit pendingText="Menyimpan…">Simpan</Submit>
          <Submit className="danger" formAction={deletePettyAction} formNoValidate confirmText={`Hapus "${e.description}"? Nggak bisa dibalikin.`}>Hapus</Submit>
        </div>
      </form>
    </>
  );
}

import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { openRoom } from "@/lib/teamChat";

// Pintu dari panel Fitur proyek ke ruang chat proyek ini.
export default async function ProjectChat({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const room = openRoom(db(), user, `p${Number((await params).id)}`);
  if (!room) notFound();
  redirect(`/chat?r=${room.key}`);
}

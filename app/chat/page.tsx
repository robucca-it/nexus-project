import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { MAX_TEAM_MESSAGE, listRooms, openRoom, roomMessages } from "@/lib/teamChat";
import type { SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { RoomPicker } from "@/lib/ui/RoomPicker";
import { TeamChat } from "@/lib/ui/TeamChat";
import { getT, pageTitle } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";
import { objectStore } from "@/lib/storage";
import { RoomBadge } from "@/lib/ui/ChatUnread";

export const generateMetadata = pageTitle(m("Chat Tim", "Team Chat"));

export default async function ChatPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const conn = db();
  const room = openRoom(user, (await searchParams).r ?? "all");
  if (!room) redirect("/chat"); // ruang tertutup, atau tautan lama ke ruang proyek
  const messages = roomMessages(conn, user.id, room);
  // Ditandai sudah dibaca oleh TeamChat begitu tampil di layar, bukan saat halaman dirender.
  const rooms = listRooms(conn, user);
  const list = (
    <ul>
      {rooms.map((r) => (
        <li key={r.key}>
          <Link href={`/chat?r=${r.key}`} aria-current={r.key === room.key ? "page" : undefined}>
            <b>{t(r.label)}{r.key !== room.key && <RoomBadge room={r.key} />}</b>
            <span className="muted">{t(r.sub)}{r.lastAt ? ` · ${r.lastAt.slice(11)}` : ""}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
  return (
    <>
      <h1 className="sr">{t("Chat tim", "Team chat")}</h1>
      {/* HP: tanpa tombol menu dan tab bar, jadi jalan keluarnya tombol kembali. */}
      <header className="chat-bar m-only">
        <Link href="/" className="chat-back" aria-label={t("Kembali ke Dashboard", "Back to Dashboard")}><Icon name="back" /></Link>
        <b aria-hidden="true">{t(room.label)}</b>
        <RoomPicker label={t(room.label)} room={room.key} compact>{list}</RoomPicker>
      </header>
      <div className="chat-wrap team">
        <section className="panel chat-main" aria-label={`Chat: ${t(room.label)}`}>
          <div className="ph2">
            <RoomPicker label={t(room.label)} room={room.key}>{list}</RoomPicker>
          </div>
          <TeamChat key={room.key} room={room.key} roomLabel={t(room.label)} initial={messages} maxChars={MAX_TEAM_MESSAGE} canAttach={objectStore() !== null} />
        </section>
      </div>
    </>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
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
  const room = openRoom(conn, user, (await searchParams).r ?? "all");
  if (!room) notFound();
  const messages = roomMessages(conn, user.id, room);
  // Ditandai sudah dibaca oleh TeamChat begitu tampil di layar, bukan saat halaman dirender.
  const rooms = listRooms(conn, user, room);
  const list = ([[t("Tim", "Team"), rooms.filter((r) => r.scope !== "project")], [t("Proyek", "Projects"), rooms.filter((r) => r.scope === "project")]] as const).map(([title, group]) => (
    <div key={title}>
      <h2>{title}</h2>
      {group.length === 0 ? (
        <p className="muted chat-note">{t("Belum ada proyek aktif.", "No active projects.")}</p>
      ) : (
        <ul>
          {group.map((r) => (
            <li key={r.key}>
              <Link href={`/chat?r=${r.key}`} aria-current={r.key === room.key ? "page" : undefined}>
                <b>{t(r.label)}{r.key !== room.key && <RoomBadge room={r.key} />}</b>
                <span className="muted">{t(r.sub)}{r.lastAt ? ` · ${r.lastAt.slice(11)}` : ""}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  ));
  return (
    <>
      <h1 className="sr">{t("Chat tim", "Team chat")}</h1>
      <header className="ph m-only">
        <div className="ph-row">
          <div className="ph-t">
            <RoomPicker label={t(room.label)} room={room.key}>{list}</RoomPicker>
          </div>
          {room.projectId && (
            <div className="ph-act">
              <Link className="btn ghost icx" href={`/projects/${room.projectId}`} aria-label={t("Buka proyek", "Open project")} title={t("Buka proyek", "Open project")}><Icon name="projects" /></Link>
            </div>
          )}
        </div>
      </header>
      <div className="chat-wrap team">
        <aside className="panel chat-list" aria-label={t("Ruang chat", "Chat rooms")}>
          {list}
        </aside>
        <section className="panel chat-main" aria-label={`Chat: ${t(room.label)}`}>
          <div className="ph2">
            <h2>{t(room.label)}</h2>
            {room.projectId && <Link className="btn ghost small" href={`/projects/${room.projectId}`}>{t("Buka proyek", "Open project")}</Link>}
          </div>
          <TeamChat key={room.key} room={room.key} roomLabel={t(room.label)} initial={messages} maxChars={MAX_TEAM_MESSAGE} canAttach={objectStore() !== null} />
        </section>
      </div>
    </>
  );
}

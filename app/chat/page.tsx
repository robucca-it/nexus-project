import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { MAX_TEAM_MESSAGE, listRooms, markRead, openRoom, roomMessages } from "@/lib/teamChat";
import type { SearchParams } from "@/lib/ui/Flash";
import { PageHeader } from "@/lib/ui/Page";
import { TeamChat } from "@/lib/ui/TeamChat";

export const metadata = { title: "Chat · Narta Dev" };

export default async function ChatPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const conn = db();
  const room = openRoom(conn, user, (await searchParams).r ?? "all");
  if (!room) notFound();
  const messages = roomMessages(conn, user.id, room);
  if (messages.length) markRead(conn, user.id, room.key, messages[messages.length - 1].id);
  const rooms = listRooms(conn, user, room);
  return (
    <>
      <PageHeader title="Chat" icon="chats" color="#34c759" sub="Ruang bersama, per divisi, dan per proyek" />
      <div className="chat-wrap">
        <aside className="panel chat-list" aria-label="Ruang chat">
          {([["Tim", rooms.filter((r) => r.scope !== "project")], ["Proyek", rooms.filter((r) => r.scope === "project")]] as const).map(([title, list]) => (
            <div key={title}>
              <h2>{title}</h2>
              {list.length === 0 ? (
                <p className="muted chat-note">Belum ada proyek aktif.</p>
              ) : (
                <ul>
                  {list.map((r) => (
                    <li key={r.key}>
                      <Link href={`/chat?r=${r.key}`} aria-current={r.key === room.key ? "page" : undefined}>
                        <b>{r.label}{r.key !== room.key && r.unread > 0 && <span className="badge" aria-label={`${r.unread} pesan belum dibaca`}>{r.unread > 99 ? "99+" : r.unread}</span>}</b>
                        <span className="muted">{r.sub}{r.lastAt ? ` · ${r.lastAt.slice(11)}` : ""}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </aside>
        <section className="panel chat-main" aria-label={`Chat: ${room.label}`}>
          <div className="ph2">
            <h2>{room.label}</h2>
            {room.projectId && <Link className="btn ghost small" href={`/projects/${room.projectId}`}>Buka proyek</Link>}
          </div>
          <TeamChat key={room.key} room={room.key} roomLabel={room.label} initial={messages} maxChars={MAX_TEAM_MESSAGE} />
          <p className="muted chat-note">{room.scope === "all" ? "Terlihat oleh semua akun." : room.scope === "project" ? "Terlihat oleh anggota divisi proyek ini dan super admin." : `Terlihat oleh tim ${room.label} dan super admin.`} Pesan baru muncul sendiri dalam beberapa detik. Enter untuk kirim, Shift+Enter untuk baris baru.</p>
        </section>
      </div>
    </>
  );
}

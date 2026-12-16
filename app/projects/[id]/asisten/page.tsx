import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { aiStatus } from "@/lib/ai";
import { brandContext } from "@/lib/brands";
import { MAX_CHAT_MESSAGES, MAX_MESSAGE_CHARS, chatMessages, listChats } from "@/lib/assistant";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/util";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { AssistantChat } from "@/lib/ui/AssistantChat";
import { Icon } from "@/lib/ui/Icon";
import { PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { deleteChatAction, proposeMemoryAction } from "./actions";

export const metadata = { title: "Asisten AI · Narta Dev" };

export default async function AssistantPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const conn = db();
  const p = conn
    .prepare("SELECT p.id, p.code, p.agency, p.title, p.brand_id, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?")
    .get(Number((await params).id)) as { id: number; code: string; agency: string; title: string; brand_id: number | null; client: string } | undefined;
  if (!p || !canAccess(user, p.agency)) notFound();
  const brand = p.brand_id ? brandContext(conn, user, p.brand_id) : null;
  const chats = listChats(conn, p.id);
  const asked = Number((await searchParams).c);
  const chat = chats.find((c) => c.id === asked) ?? null;
  const messages = chat ? chatMessages(conn, p.id, chat.id) : [];
  const base = `/projects/${p.id}/asisten`;
  return (
    <>
      <PageHeader back={{ href: `/projects/${p.id}`, label: p.title }} title="Asisten AI" icon="sparkle" color="#5856d6"
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>}>
        {chat && <Link className="btn ghost small" href={base}><Icon name="plus" />Percakapan baru</Link>}
      </PageHeader>
      <Flash searchParams={searchParams} />
      {!aiStatus().keySet && <div className="alert err">Fitur AI belum aktif di server ini (kunci API belum diisi), jadi asisten belum bisa menjawab.</div>}
      <p className="muted bm-ctx">
        {brand
          ? <>Asisten memakai pengetahuan resmi brand <Link href={`/brands/${brand.brandId}`}>{brand.name}</Link>: {brand.used} kartu{brand.missing.length ? `, ${brand.missing.length} kategori belum tersedia` : ""}{brand.omitted.length ? `, ${brand.omitted.length} kartu tidak dimuat karena terlalu panjang` : ""}. Draf dan usulan yang belum disetujui tidak dibaca.</>
          : <>Proyek ini belum terhubung ke brand, jadi asisten hanya memakai data proyek. Hubungkan di <Link href={`/projects/${p.id}`}>halaman proyek</Link>.</>}
      </p>
      <div className="chat-wrap">
        <aside className="panel chat-list" aria-label="Daftar percakapan">
          <h2>Percakapan</h2>
          {chats.length === 0 ? <p className="muted">Belum ada percakapan di proyek ini.</p> : (
            <ul>
              {chats.map((c) => (
                <li key={c.id}>
                  <Link href={`${base}?c=${c.id}`} aria-current={c.id === chat?.id ? "page" : undefined}>
                    <b>{c.title}</b>
                    <span className="muted">{c.creator ?? "Akun terhapus"} · {fmtDate(c.created_at)} · {c.messages} pesan</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </aside>
        <section className="panel chat-main" aria-label={chat ? `Percakapan: ${chat.title}` : "Percakapan baru"}>
          <div className="ph2">
            <h2>{chat ? chat.title : "Percakapan baru"}</h2>
            {chat && (
              <form action={deleteChatAction}>
                <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="chat_id" value={chat.id} />
                <Submit className="ib danger" aria-label="Hapus percakapan ini" title="Hapus percakapan" confirmText="Hapus percakapan ini untuk semua anggota tim? Tindakan ini tidak bisa dibatalkan."><Icon name="trash" /></Submit>
              </form>
            )}
          </div>
          <AssistantChat key={`${chat?.id ?? "baru"}:${messages.length}`} projectId={p.id} chatId={chat?.id ?? null} messages={messages}
            full={messages.length + 2 > MAX_CHAT_MESSAGES} maxChars={MAX_MESSAGE_CHARS} me={user.name} />
          {chat && brand && messages.length >= 2 && (
            <form action={proposeMemoryAction} className="bm-propose">
              <input type="hidden" name="project_id" value={p.id} /><input type="hidden" name="chat_id" value={chat.id} />
              <div>
                <b>Simpan hasil diskusi ke Brand Memory</b>
                <p className="muted">AI menyusun paling banyak 5 usulan dari hal yang dinyatakan atau disetujui tim di percakapan ini. Usulan masuk antrean persetujuan brand {brand.name}; belum dipakai AI sampai disetujui admin.</p>
              </div>
              <Submit className="ghost small" pendingText="Menyusun usulan"><Icon name="sparkle" />Usulkan memori</Submit>
            </form>
          )}
          <p className="muted chat-note">Asisten membaca judul, scope, klien, strategi konten, dan tugas terbuka proyek ini. Jawabannya bahan diskusi, bukan keputusan, dan tidak memberi angka harga atau RAB. Percakapan terlihat oleh semua anggota divisi proyek.</p>
        </section>
      </div>
    </>
  );
}

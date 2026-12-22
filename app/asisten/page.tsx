import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { aiStatus } from "@/lib/ai";
import { MAX_CHAT_MESSAGES, MAX_MESSAGE_CHARS, canUseScope, chatContext, chatMessages, getChat, listChats, scopeFromParams, scopeHref, type Scope } from "@/lib/assistant";
import { listBrands } from "@/lib/brands";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { AssistantChat } from "@/lib/ui/AssistantChat";
import { BRIEF_LIMITS } from "@/lib/briefFiles";
import { Icon } from "@/lib/ui/Icon";
import { PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { cancelActionAction, approveChangeAction, cancelChangeAction, rejectChangeAction, deleteChatAction, proposeMemoryAction, runActionAction } from "./actions";
import { chatChanges } from "@/lib/assistantChanges";
import { changeCard } from "@/lib/ui/changeCard";
import type { ChangeCard } from "@/lib/ui/ChangeCards";
import { chatActions } from "@/lib/assistantActions";
import type { Card } from "@/lib/ui/ActionCards";
import { chatPdfs, pdfHref } from "@/lib/pdfDocs";
import type { PdfCard } from "@/lib/ui/PdfCards";
import { getT, pageTitle } from "@/lib/i18nServer";

export const generateMetadata = pageTitle("Sora");

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export default async function AssistantPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const conn = db();
  const sp = await searchParams;
  const chat = /^\d{1,9}$/.test(one(sp.c) ?? "") ? getChat(conn, user, Number(sp.c)) : null;
  // Chat terpilih menentukan konteks; tanpa chat, konteks dari alamat (?proyek= / ?brand=), lalu umum.
  let scope: Scope = chat?.scope ?? scopeFromParams({ proyek: one(sp.proyek), brand: one(sp.brand), ke: one(sp.ke) });
  if (!chat && !canUseScope(conn, user, scope)) scope = { kind: "umum" };
  const ctx = chatContext(conn, user, scope);
  const messages = chat ? chatMessages(conn, user, chat.id) : [];
  const chats = listChats(conn, user);
  // Kartu draf tampil di bawah jawaban Asisten untuk pertanyaan yang memicunya.
  const cards: Record<number, Card[]> = {};
  if (chat) {
    for (const a of chatActions(conn, chat.id)) {
      const at = messages.find((m) => m.role === "assistant" && m.id > a.message_id)?.id ?? a.message_id;
      (cards[at] ??= []).push({ id: a.id, summary: a.summary, status: a.status, result: a.result, href: a.href, runBy: a.run_by_name });
    }
  }
  const changes: Record<number, ChangeCard[]> = {};
  if (chat) {
    for (const c of chatChanges(conn, chat.id)) {
      if (c.message_id === null) continue;
      const at = messages.find((m) => m.role === "assistant" && m.id > c.message_id!)?.id ?? c.message_id;
      (changes[at] ??= []).push(changeCard(user, c));
    }
  }
  const pdfs: Record<number, PdfCard[]> = {};
  if (chat) {
    for (const d of chatPdfs(conn, chat.id)) {
      const at = messages.find((m) => m.role === "assistant" && m.id > d.message_id)?.id ?? d.message_id;
      (pdfs[at] ??= []).push({ id: d.id, title: d.title, href: pdfHref(d) });
    }
  }
  const ask = one(sp.tanya)?.slice(0, 500);

  const ag = scopeOf(user);
  const projects = conn
    .prepare("SELECT id, code, title FROM projects WHERE (? IS NULL OR agency=?) ORDER BY id DESC LIMIT 200")
    .all(ag, ag) as { id: number; code: string; title: string }[];
  const brands = listBrands(conn, user);
  const scopeKey = scope.kind === "proyek" ? `proyek:${scope.projectId}` : scope.kind === "brand" ? `brand:${scope.brandId}` : "umum";
  const project = scope.kind === "proyek" ? projects.find((p) => p.id === scope.projectId) ?? (conn.prepare("SELECT id, code, title FROM projects WHERE id=?").get(scope.projectId) as { id: number; code: string; title: string } | undefined) : undefined;
  const brand = ctx?.brand ?? null;

  return (
    <>
      <PageHeader title="Sora" icon="sparkle" color="#5856d6" />
      <Flash searchParams={searchParams} />
      {!aiStatus().keySet && <div className="alert err">{t("AI belum aktif di server ini.", "AI is not enabled on this server.")}</div>}
      <section className="panel mbc as-card room" aria-label="Sora">
        <aside className="chat-list as-list" aria-label={t("Daftar percakapan", "Conversation list")}>
          <div className="as-head">
            <h2>{t("Percakapan", "Conversations")}</h2>
            {chat && <Link className="btn ghost small" href={scopeHref(scope)} title={t("Percakapan baru", "New conversation")}><Icon name="plus" />{t("Baru", "New")}</Link>}
          </div>
          {chats.length === 0 ? <p className="muted">{t("Belum ada percakapan.", "No conversations yet.")}</p> : (
            <ul>
              {chats.map((c) => (
                <li key={c.id}>
                  <Link href={`/asisten?c=${c.id}`} aria-current={c.id === chat?.id ? "page" : undefined}>
                    <b>{c.title}</b>
                    <span className="muted ctx-l">{t(c.label)}</span>
                    <span className="muted">{c.creator ?? t("Akun dihapus", "Deleted account")} · {t.date(c.last_at)} · {c.messages}{t(" pesan", c.messages === 1 ? " message" : " messages")}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </aside>
        <div className="chat-main as-main" role="region" aria-label={chat ? t(`Percakapan: ${chat.title}`, `Conversation: ${chat.title}`) : t("Percakapan baru", "New conversation")}>
          <div className="ph2">
            <h2>{chat ? chat.title : t("Percakapan baru", "New conversation")}</h2>
            {chat && (
              <form action={deleteChatAction}>
                <input type="hidden" name="chat_id" value={chat.id} />
                <Submit className="ib danger" aria-label={t("Hapus percakapan ini", "Delete this conversation")} title={t("Hapus percakapan", "Delete conversation")}
                  confirmText={scope.kind === "umum" ? t("Hapus percakapan ini? Tindakan ini tidak dapat dibatalkan.", "Delete this conversation? This cannot be undone.") : t("Hapus percakapan ini untuk seluruh tim? Tindakan ini tidak dapat dibatalkan.", "Delete this conversation for the whole team? This cannot be undone.")}><Icon name="trash" /></Submit>
              </form>
            )}
          </div>
          {chat ? (
            <p className="muted chat-ctx">
              <Icon name={scope.kind === "proyek" ? "projects" : scope.kind === "brand" ? "brand" : "lock"} />
              {scope.kind === "proyek" && project ? <Link href={`/projects/${project.id}`}>{project.code} · {project.title}</Link> : <span>{t(chat.label)}</span>}
              {scope.kind === "umum" ? <span>{t("Hanya Anda yang dapat melihat", "Visible only to you")}</span> : <BrandNote brand={brand} />}
            </p>
          ) : (
            <form className="chat-ctx chat-pick" action="/asisten">
              <label className="sr" htmlFor="ctx-pick">{t("Konteks percakapan", "Conversation context")}</label>
              <select id="ctx-pick" name="ke" defaultValue={scopeKey} key={scopeKey}>
                <option value="umum">{t("Umum (privat)", "General (private)")}</option>
                {projects.length > 0 && (
                  <optgroup label={t("Proyek", "Projects")}>
                    {projects.map((p) => <option key={p.id} value={`proyek:${p.id}`}>{p.code} · {p.title}</option>)}
                  </optgroup>
                )}
                {brands.length > 0 && (
                  <optgroup label={t("Brand", "Brands")}>
                    {brands.map((b) => <option key={b.id} value={`brand:${b.id}`}>{b.name}</option>)}
                  </optgroup>
                )}
              </select>
              <button className="ghost small">{t("Terapkan", "Apply")}</button>
              {scope.kind !== "umum" && <BrandNote brand={brand} />}
            </form>
          )}
          <AssistantChat key={`${chat?.id ?? scopeKey}:${messages.length}`} chatId={chat?.id ?? null}
            projectId={chat ? null : scope.kind === "proyek" ? scope.projectId : null} brandId={chat ? null : scope.kind === "brand" ? scope.brandId : null}
            messages={messages} full={messages.length + 2 > MAX_CHAT_MESSAGES} maxChars={MAX_MESSAGE_CHARS} me={user.name}
            initialText={chat ? undefined : ask} cards={cards} run={runActionAction} cancel={cancelActionAction} pdfs={pdfs}
            changes={changes} approve={approveChangeAction} reject={rejectChangeAction} cancelChange={cancelChangeAction}
            lead={scope.kind === "umum" ? BRIEF_LIMITS : undefined}
            placeholder={scope.kind === "proyek" ? t("Tanyakan tentang proyek ini", "Ask about this project") : scope.kind === "brand" ? t("Tanyakan tentang brand ini", "Ask about this brand") : t("Tanyakan apa saja", "Ask anything")} />
          {chat && brand && messages.length >= 2 && (
            <form action={proposeMemoryAction} className="bm-propose">
              <input type="hidden" name="chat_id" value={chat.id} />
              <div>
                <b>{t("Simpan ke Brand Memory", "Save to Brand Memory")}</b>
              </div>
              <Submit className="ghost small" pendingText={t("Menyusun…", "Drafting…")}><Icon name="sparkle" />{t("Usulkan memori", "Suggest memory")}</Submit>
            </form>
          )}
        </div>
      </section>
    </>
  );
}

async function BrandNote({ brand }: { brand: { brandId: number; name: string; used: number; missing: string[] } | null }) {
  const t = await getT();
  if (!brand) return <span>{t("Tanpa Brand Memory", "No Brand Memory")}</span>;
  return (
    <span>
      <Link href={`/brands/${brand.brandId}`}>{brand.name}</Link>: {brand.used}{t(" kartu", brand.used === 1 ? " card" : " cards")}{brand.missing.length ? t(`, ${brand.missing.length} kategori kosong`, `, ${brand.missing.length} empty ${brand.missing.length === 1 ? "category" : "categories"}`) : ""}
    </span>
  );
}

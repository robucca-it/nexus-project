import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { aiStatus } from "@/lib/ai";
import { MAX_CHAT_MESSAGES, MAX_MESSAGE_CHARS, canUseScope, chatContext, chatMessages, getChat, listChats, scopeFromParams, scopeHref, type Scope } from "@/lib/assistant";
import { listBrands } from "@/lib/brands";
import { projectLabel } from "@/lib/projectNames";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { AssistantChat } from "@/lib/ui/AssistantChat";
import { BRIEF_LIMITS } from "@/lib/briefFiles";
import { Icon } from "@/lib/ui/Icon";
import { ChatRoom } from "@/lib/ui/ChatRoom";
import { ProjectSelect } from "@/lib/ui/ProjectSelect";
import { Submit } from "@/lib/ui/Submit";
import { cancelActionAction, approveChangeAction, cancelChangeAction, rejectChangeAction, deleteChatAction, proposeMemoryAction, runActionAction } from "./actions";
import { chatChanges } from "@/lib/assistantChanges";
import { changeCard } from "@/lib/ui/changeCard";
import type { ChangeCard } from "@/lib/ui/ChangeCards";
import { chatActions } from "@/lib/assistantActions";
import type { Card } from "@/lib/ui/ActionCards";
import { chatPdfs, pdfHref } from "@/lib/pdfDocs";
import type { PdfCard } from "@/lib/ui/PdfCards";
import { chatSketches } from "@/lib/sketch";
import type { SketchCard } from "@/lib/ui/SketchCards";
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
  const sketches: Record<number, SketchCard[]> = {};
  if (chat) {
    for (const d of chatSketches(conn, chat.id)) {
      const at = messages.find((m) => m.role === "assistant" && m.id > d.message_id)?.id ?? d.message_id;
      (sketches[at] ??= []).push({ id: d.id, spec: d.spec });
    }
  }
  const ask = one(sp.tanya)?.slice(0, 500);

  const ag = scopeOf(user);
  const projects = conn
    .prepare("SELECT p.id, p.title, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE (? IS NULL OR p.agency=?) ORDER BY p.id DESC LIMIT 200")
    .all(ag, ag) as { id: number; title: string; client: string }[];
  const brands = listBrands(conn, user);
  const scopeKey = scope.kind === "proyek" ? `proyek:${scope.projectId}` : scope.kind === "brand" ? `brand:${scope.brandId}` : "umum";
  const project = scope.kind === "proyek" ? projects.find((p) => p.id === scope.projectId) ?? (conn.prepare("SELECT id, title FROM projects WHERE id=?").get(scope.projectId) as { id: number; title: string } | undefined) : undefined;
  const brand = ctx?.brand ?? null;

  const list = (
    <ul>
      <li><Link href={scopeHref(scope)} aria-current={chat ? undefined : "page"}><b>{t("Percakapan baru", "New conversation")}</b></Link></li>
      {chats.map((c) => (
        <li key={c.id}>
          <Link href={`/asisten?c=${c.id}`} aria-current={c.id === chat?.id ? "page" : undefined}>
            <b>{c.title}</b>
            <span className="muted ctx-l">{t(c.label)} · {c.creator ?? t("Akun dihapus", "Deleted account")} · {t.date(c.last_at)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
  const note = scope.kind === "umum" ? <>{t("Umum", "General")} · {t("Hanya Anda yang dapat melihat", "Visible only to you")}</>
    : <>{project && <><Link href={`/projects/${project.id}`}>{project.title}</Link> · </>}<BrandNote brand={brand} /></>;
  // Konteks dipilih sebelum percakapan dimulai; sesudahnya tetap.
  const contexts = [
    { value: "umum", label: t("Umum (privat)", "General (private)"), href: "/asisten?ke=umum" },
    ...projects.map((p) => ({ value: `proyek:${p.id}`, label: projectLabel(p), href: `/asisten?ke=proyek:${p.id}`, group: t("Proyek", "Projects") })),
    ...brands.map((b) => ({ value: `brand:${b.id}`, label: b.name, href: `/asisten?ke=brand:${b.id}`, group: t("Brand", "Brands") })),
  ];
  const pickContext = (icon: boolean) => <ProjectSelect current={scopeKey} options={contexts} icon={icon} label={t("Konteks percakapan", "Conversation context")} />;
  const manage = chat && (
    <>
      {brand && messages.length >= 2 && (
        <form action={proposeMemoryAction}>
          <input type="hidden" name="chat_id" value={chat.id} />
          <Submit className="act" title={t("Simpan ke Brand Memory", "Save to Brand Memory")}><Icon name="brand" /><span className="sl">{t("Usulkan memori", "Suggest memory")}</span></Submit>
        </form>
      )}
      <form action={deleteChatAction}>
        <input type="hidden" name="chat_id" value={chat.id} />
        <Submit className="act danger" aria-label={t("Hapus percakapan ini", "Delete this conversation")} title={t("Hapus percakapan", "Delete conversation")}
          confirmText={scope.kind === "umum" ? t("Hapus percakapan ini? Tindakan ini tidak dapat dibatalkan.", "Delete this conversation? This cannot be undone.") : t("Hapus percakapan ini untuk seluruh tim? Tindakan ini tidak dapat dibatalkan.", "Delete this conversation for the whole team? This cannot be undone.")}><Icon name="trash" /></Submit>
      </form>
    </>
  );

  return (
    <ChatRoom title="Sora" feature="Sora" label={chat ? chat.title : t("Percakapan baru", "New conversation")} pick={t("Ganti percakapan", "Switch conversation")} list={list} note={note}
      actions={manage ?? pickContext(false)} barActions={manage ?? pickContext(true)} back={{ href: "/", label: "Dashboard" }}
      alerts={<><Flash searchParams={searchParams} />{!aiStatus().keySet && <div className="alert err">{t("AI belum aktif di server ini.", "AI is not enabled on this server.")}</div>}</>}>
      <AssistantChat key={`${chat?.id ?? scopeKey}:${messages.length}`} chatId={chat?.id ?? null}
        projectId={chat ? null : scope.kind === "proyek" ? scope.projectId : null} brandId={chat ? null : scope.kind === "brand" ? scope.brandId : null}
        messages={messages.map(({ authorId, at, ...x }) => ({ ...x, mine: authorId === user.id, day: at.slice(0, 10), time: at.slice(11) }))} full={messages.length + 2 > MAX_CHAT_MESSAGES} maxChars={MAX_MESSAGE_CHARS}
        initialText={chat ? undefined : ask} cards={cards} run={runActionAction} cancel={cancelActionAction} pdfs={pdfs} sketches={sketches}
        changes={changes} approve={approveChangeAction} reject={rejectChangeAction} cancelChange={cancelChangeAction}
        limits={BRIEF_LIMITS} lead={scope.kind === "umum"}
        placeholder={scope.kind === "proyek" ? t("Tanyakan tentang proyek ini", "Ask about this project") : scope.kind === "brand" ? t("Tanyakan tentang brand ini", "Ask about this brand") : t("Tanyakan apa saja", "Ask anything")} />
    </ChatRoom>
  );
}

async function BrandNote({ brand }: { brand: { brandId: number; name: string; used: number; missing: string[] } | null }) {
  const t = await getT();
  if (!brand) return <>{t("Tanpa Brand Memory", "No Brand Memory")}</>;
  return (
    <>
      <Link href={`/brands/${brand.brandId}`}>{brand.name}</Link>: {brand.used}{t(" kartu", brand.used === 1 ? " card" : " cards")}{brand.missing.length ? t(`, ${brand.missing.length} kategori kosong`, `, ${brand.missing.length} empty ${brand.missing.length === 1 ? "category" : "categories"}`) : ""}
    </>
  );
}

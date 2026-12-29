"use server";

import { redirect } from "next/navigation";
import { AiError, draftReplies } from "@/lib/ai";
import { requireUser } from "@/lib/auth";
import { brandContext } from "@/lib/brands";
import { db } from "@/lib/db";
import { m, plural } from "@/lib/i18n";
import { createRepliz, readKey } from "@/lib/repliz";
import { maySeeSocial, platformName, socialAccounts } from "@/lib/social";
import { COMMENT_GAP_MS, draftItems, refreshComments, saveDrafts, sendReply, setHandled, type CommentResult } from "@/lib/socialComments";
import { clientBrands } from "@/lib/socialInsight";
import { intOrNull, str } from "@/lib/util";

const back = (fd: FormData | null, k?: "ok" | "err", msg?: string): never => {
  const q = new URLSearchParams();
  const group = fd && str(fd, "klien", 20);
  if (group && /^(internal|\d+)$/.test(group)) q.set("klien", group);
  if (fd?.get("tampil") === "selesai") q.set("tampil", "selesai");
  if (k && msg) q.set(k, msg);
  redirect(`/media-sosial/komentar${q.size ? `?${q}` : ""}`);
};

async function gate() {
  const user = await requireUser();
  if (!maySeeSocial(user)) redirect("/");
  const conn = db();
  const key = readKey(conn);
  return { user, conn, api: key && createRepliz(key) };
}
const finish = (fd: FormData, r: CommentResult, ok: string) => (r.ok ? back(fd, "ok", ok) : back(fd, "err", r.error));

export async function replyToComment(fd: FormData) {
  const { user, conn, api } = await gate();
  finish(fd, await sendReply(conn, api, user, intOrNull(fd, "id") ?? 0, str(fd, "reply", 5000)), m("Balasan terkirim.", "Reply sent."));
}

export async function closeComment(fd: FormData) {
  const { user, conn, api } = await gate();
  finish(fd, await setHandled(conn, api, user, intOrNull(fd, "id") ?? 0, true), m("Komentar ditandai selesai.", "Comment marked as done."));
}

export async function reopenComment(fd: FormData) {
  const { user, conn, api } = await gate();
  finish(fd, await setHandled(conn, api, user, intOrNull(fd, "id") ?? 0, false), m("Komentar dibuka kembali.", "Comment reopened."));
}

export async function reloadComments(fd: FormData) {
  const { conn } = await gate();
  await refreshComments(conn, COMMENT_GAP_MS);
  back(fd);
}

/** Sora menyiapkan draf untuk satu klien. Satu klien per panggilan, supaya konteks antarbrand tidak tercampur. */
export async function prepareReplies(fd: FormData) {
  const { user, conn } = await gate();
  const accounts = socialAccounts(conn, user);
  const clientId = intOrNull(fd, "client_id");
  const items = draftItems(conn, accounts, clientId);
  if (items.length === 0) back(fd, "ok", m("Tidak ada komentar yang perlu disiapkan.", "There are no comments to prepare."));
  const clientName = accounts.find((a) => a.clientId === clientId)?.client ?? "Studio Narta";
  const st = clientId === null ? undefined : (conn.prepare(
    "SELECT s.tone, s.guardrails FROM content_strategies s JOIN projects p ON p.id=s.project_id WHERE p.client_id=? AND p.agency='NRT' ORDER BY s.updated_at DESC LIMIT 1",
  ).get(clientId) as { tone: string | null; guardrails: string | null } | undefined);
  const brands = clientId === null ? [] : clientBrands(conn, clientId);
  // Klien dengan beberapa brand: tidak diketahui akunnya milik brand mana, jadi pengetahuan dan strategi brand tidak dipakai.
  const one = brands.length <= 1;
  let r;
  try {
    r = await draftReplies({
      clientName, tone: (one && st?.tone) || null, guardrails: (one && st?.guardrails) || null, brand: brands.length === 1 ? (brandContext(conn, user, brands[0])?.text ?? null) : null,
      items: items.map((i) => ({ ...i, platform: platformName(i.platform) })),
    }, user.id);
  } catch (e) {
    if (e instanceof AiError) back(fd, "err", e.message);
    throw e;
  }
  const { drafts, notes } = saveDrafts(conn, items, r.items);
  if (!drafts) back(fd, "ok", m(`${notes} komentar perlu jawaban tim.`, `${notes} ${plural(notes, "comment")} ${notes === 1 ? "needs" : "need"} an answer from the team.`));
  back(fd, "ok", notes
    ? m(`${drafts} draf balasan siap ditinjau. ${notes} komentar perlu jawaban tim.`, `${drafts} ${plural(drafts, "reply draft")} ready for review. ${notes} ${plural(notes, "comment")} ${notes === 1 ? "needs" : "need"} an answer from the team.`)
    : m(`${drafts} draf balasan siap ditinjau.`, `${drafts} ${plural(drafts, "reply draft")} ready for review.`));
}

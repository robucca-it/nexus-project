import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { m, plural, type T } from "@/lib/i18n";
import { getT, pageTitle } from "@/lib/i18nServer";
import { maySeeSocial, platformName, socialAccounts, socialStatus, type SocialAccount } from "@/lib/social";
import { commentStatus, listComments, replyLimit, type CommentRow } from "@/lib/socialComments";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { NavSelect } from "@/lib/ui/NavSelect";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { SocialTabs } from "@/lib/ui/SocialTabs";
import { wibTime } from "@/lib/ui/ScheduleTag";
import { Submit } from "@/lib/ui/Submit";
import { closeComment, prepareReplies, reloadComments, reopenComment, replyToComment } from "./actions";
import { Toast } from "@/lib/ui/Toast";

export const generateMetadata = pageTitle(m("Komentar", "Comments"));

const handle = (a: SocialAccount) => (a.username ? `@${a.username}` : a.name);
const keyOf = (a: SocialAccount) => (a.clientId === null ? "internal" : String(a.clientId));

function Comment({ t, c, a, hidden }: { t: T; c: CommentRow; a: SocialAccount; hidden: React.ReactNode }) {
  const busy = c.reply_state === "mengirim";
  return (
    <li className="cmt" id={`k${c.id}`}>
      <div className="cmt-h">
        <b>{c.author || t("Tanpa nama", "Unnamed")}</b>
        <span className="muted">{platformName(a.platform)} {handle(a)} · {wibTime(c.commented_at, t)}{c.is_reply ? t(" · membalas komentar lain", " · replying to another comment") : ""}</span>
      </div>
      <p className="cmt-b">{c.body || <span className="muted">{t("Gambar atau stiker", "Image or sticker")}</span>}</p>
      {(c.post_text || c.post_url) && <p className="cmt-p muted">{t("Di unggahan: ", "On post: ")}{c.post_url ? <a href={c.post_url} target="_blank" rel="noreferrer">{c.post_text ?? t("Lihat unggahan", "View post")}</a> : c.post_text}</p>}
      {c.status === "menunggu" ? (
        <form action={replyToComment} key={`${c.draft ?? ""}|${c.note ?? ""}|${c.error ?? ""}`}>
          {hidden}<input type="hidden" name="id" value={c.id} />
          {c.note && <p className="cmt-n">{c.note}</p>}
          <textarea name="reply" rows={2} maxLength={replyLimit(a.platform)} defaultValue={c.draft ?? ""} disabled={busy} aria-label={t(`Balasan untuk ${c.author}`, `Reply to ${c.author}`)} placeholder={t("Tulis balasan", "Write a reply")} />
          {c.error && <p className="overdue">{t(c.error)}</p>}
          <div className="row fr">
            <Submit className="small" disabled={busy} pendingText={t("Mengirim…", "Sending…")}>{busy ? t("Mengirim…", "Sending…") : t("Kirim balasan", "Send reply")}</Submit>
            <Submit className="small ghost" formAction={closeComment} disabled={busy} pendingText={t("Menyimpan…", "Saving…")}>{t("Selesai tanpa balasan", "Done without reply")}</Submit>
          </div>
        </form>
      ) : (
        <div className="cmt-d">
          {c.reply && <p className="cmt-r">{c.reply}</p>}
          <div className="row">
            <span className="muted">{c.reply_state === "terkirim" ? t("Dibalas", "Replied") : c.handler ? t("Selesai tanpa balasan", "Done without reply") : t("Ditangani di Repliz", "Handled in Repliz")}{c.handler ? t(` oleh ${c.handler}`, ` by ${c.handler}`) : ""}{c.handled_at ? ` · ${wibTime(c.handled_at, t)}` : ""}</span>
            {!c.reply_state && !c.error && <form action={reopenComment}>{hidden}<input type="hidden" name="id" value={c.id} /><Submit className="small ghost" pendingText={t("Membuka…", "Reopening…")}>{t("Buka kembali", "Reopen")}</Submit></form>}
          </div>
          {c.error && <p className="muted">{t(c.error)}</p>}
        </div>
      )}
    </li>
  );
}

export default async function CommentsPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  if (!maySeeSocial(user)) redirect("/");
  const sp = await searchParams;
  const conn = db();
  const connected = socialStatus(conn).connected;
  const { syncedAt, error } = commentStatus(conn);
  const all = socialAccounts(conn, user);
  const names = new Map(all.map((a) => [keyOf(a), a.client ?? "Internal Studio Narta"]));
  const group = typeof sp.klien === "string" && names.has(sp.klien) ? sp.klien : null;
  const done = sp.tampil === "selesai";
  const shown = group ? all.filter((a) => keyOf(a) === group) : all;
  const { rows, total } = listComments(conn, shown, done ? "selesai" : "menunggu");
  const waiting = listComments(conn, all, "menunggu", 0).total;
  const byId = new Map(all.map((a) => [a.id, a]));
  const groups = [...Map.groupBy(rows, (c) => keyOf(byId.get(c.account_id)!))];
  const at = (over: { klien?: string | null; selesai?: boolean }) => {
    const q = new URLSearchParams();
    const k = over.klien === undefined ? group : over.klien;
    if (k) q.set("klien", k);
    if (over.selesai ?? done) q.set("tampil", "selesai");
    return `/media-sosial/komentar${q.size ? `?${q}` : ""}`;
  };
  // Waktu pembaruan terakhir hanya ada di keterangan ikon sinkronisasi (permintaan Hans 2026-12-30).
  const syncLabel = t("Perbarui komentar", "Refresh comments") + (syncedAt ? t(`, terakhir ${wibTime(syncedAt, t)} WIB`, `, last updated ${wibTime(syncedAt, t)} WIB`) : "");
  const hidden = <>{group && <input type="hidden" name="klien" value={group} />}{done && <input type="hidden" name="tampil" value="selesai" />}</>;

  return (
    <>
      <PageHeader title={t("Media sosial", "Social media")} icon="trend" color="#ff2d55">
        {names.size > 1 && <NavSelect icon="filter" active={group !== null} label={t("Filter klien", "Filter by client")} value={at({})}
          options={[{ href: at({ klien: null }), label: t("Semua klien", "All clients") }, ...[...names].map(([k, label]) => ({ href: at({ klien: k }), label }))]} />}
        {connected && all.length > 0 && <form action={reloadComments}>{hidden}<Submit className="icsel sync" aria-label={syncLabel} title={syncLabel}><Icon name="sync" /></Submit></form>}
        <SocialTabs t={t} now="komentar" waiting={waiting} />
      </PageHeader>
      <Flash searchParams={searchParams} />
      {error && <Toast>{t(error)}</Toast>}
      <nav className="seg soc-tabs" aria-label={t("Status komentar", "Comment status")}>
        <Link href={at({ selesai: false })} aria-current={!done ? "page" : undefined}>{t("Menunggu", "Waiting")}</Link>
        <Link href={at({ selesai: true })} aria-current={done ? "page" : undefined}>{t("Selesai", "Done")}</Link>
      </nav>
      {rows.length === 0 ? (
        <div className="panel"><Empty title={!connected ? t("Repliz belum terhubung", "Repliz is not connected") : done ? t("Belum ada komentar yang ditangani", "No comments handled yet") : syncedAt ? t("Semua komentar sudah ditangani", "All comments have been handled") : t("Menunggu komentar pertama", "Waiting for the first comments")} /></div>
      ) : groups.map(([k, list]) => (
        <section key={k} className="panel" aria-label={names.get(k)}>
          <div className="ph2">
            <h2>{names.get(k)}</h2>
            {!done && list.some((c) => !c.draft && !c.note && c.body) && (
              <form action={prepareReplies}>{hidden}<input type="hidden" name="client_id" value={k === "internal" ? "" : k} />
                <Submit className="ai small" pendingText={t("Sora sedang menulis…", "Sora is writing…")}><Icon name="sparkle" />{t("Siapkan draf balasan", "Prepare reply drafts")}</Submit></form>
            )}
          </div>
          <ul className="cmts">{list.map((c) => <Comment key={c.id} t={t} c={c} a={byId.get(c.account_id)!} hidden={hidden} />)}</ul>
        </section>
      ))}
      {total > rows.length && rows.length > 0 && <p className="muted">{t(`${total - rows.length} komentar lain belum ditampilkan.`, `${total - rows.length} more ${plural(total - rows.length, "comment")} not shown.`)}</p>}
    </>
  );
}

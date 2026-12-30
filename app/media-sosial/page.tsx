import Link from "next/link";
import { redirect } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { m, plural, type T } from "@/lib/i18n";
import { getT, pageTitle } from "@/lib/i18nServer";
import { STAT_PLATFORMS } from "@/lib/repliz";
import {
  POST_SORTS, maySeeSocial, pairRows, plansPosts, platformName, socialAccounts, socialClients, socialPosts, socialStatus, socialTotals,
  type Metric, type PostSort, type SocialAccount,
} from "@/lib/social";
import { listComments } from "@/lib/socialComments";
import { scheduleBoard } from "@/lib/socialSchedule";
import { AutoRefresh } from "@/lib/ui/AutoRefresh";
import { niceTicks } from "@/lib/ticks";
import { DayChart } from "@/lib/ui/DayChart";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { NavSelect } from "@/lib/ui/NavSelect";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { PlatformBadge, platformColor } from "@/lib/ui/PlatformBadge";
import { PostThumb } from "@/lib/ui/PostThumb";
import { SocialKpis, count, signed } from "@/lib/ui/SocialKpis";
import { SocialTabs } from "@/lib/ui/SocialTabs";
import { ScheduleTag, wibTime } from "@/lib/ui/ScheduleTag";
import { Submit } from "@/lib/ui/Submit";
import { TrendArea } from "@/lib/ui/TrendArea";
import { pairAccounts, refreshSocial } from "./actions";
import { Toast } from "@/lib/ui/Toast";

export const generateMetadata = pageTitle(m("Media sosial", "Social media"));

const METRICS: Record<Metric, string> = { views: m("Tayangan per hari", "Views per day"), reach: m("Jangkauan per hari", "Reach per day"), followers: m("Pengikut per hari", "Followers per day") };
const SORTS: Record<PostSort, string> = { interaksi: m("Interaksi tertinggi", "Most engagements"), tayangan: m("Tayangan tertinggi", "Most views"), terbaru: m("Terbaru", "Newest") };
const TYPES: Record<string, string> = { image: m("Gambar", "Image"), video: "Video", reel: "Reel", album: "Carousel", story: "Story", text: m("Teks", "Text"), link: m("Tautan", "Link") };

const wib = (iso: string, t: T) => new Date(iso).toLocaleString(t.locale, { timeZone: "Asia/Jakarta", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const handle = (a: { name: string; username: string | null }) => (a.username ? `@${a.username}` : a.name);

function AccountDetail({ t, a, close }: { t: T; a: SocialAccount; close: string }) {
  const s = a.stats;
  const values = a.days.map((d) => d.value);
  const fit = a.metric === "followers";
  const ticks = values.length ? niceTicks(fit ? Math.min(...values) : 0, Math.max(...values)) : [];
  return (
    <section className="panel" aria-label={handle(a)}>
      <div className="ph2">
        <h2>{handle(a)} <span className="muted">{platformName(a.platform)}</span></h2>
        <Link className="btn ghost small" href={close} scroll={false}>{t("Semua akun", "All accounts")}</Link>
      </div>
      <dl className="facts">
        <div><dt>{t("Pengikut", "Followers")}</dt><dd>{count(t, s?.followers)}{s?.gained != null && <span className="muted"> {signed(t, s.gained)}</span>}</dd></div>
        <div><dt>{t("Tayangan", "Views")}</dt><dd>{count(t, s?.views)}</dd></div>
        <div><dt>{t("Jangkauan", "Reach")}</dt><dd>{count(t, s?.reach)}</dd></div>
        <div><dt>{t("Interaksi", "Engagements")}</dt><dd>{count(t, s?.interactions)}</dd></div>
      </dl>
      {a.metric && (
        <>
          <h3 className="soc-h">{t(METRICS[a.metric])}</h3>
          <DayChart key={a.id} label={`${t(METRICS[a.metric])}, ${handle(a)}`} fit={fit}
            points={a.days.map((d) => ({ ...d, day: t.date(d.date), label: d.value.toLocaleString(t.locale) }))}
            ticks={ticks.map((v) => ({ value: v, label: v.toLocaleString(t.locale, { notation: v >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }) }))} />
          <details className="soc-tbl">
            <summary>{t("Lihat sebagai tabel", "View as table")}</summary>
            <table><thead><tr><th>{t("Tanggal", "Date")}</th><th className="r">{t(METRICS[a.metric])}</th></tr></thead>
              <tbody>{[...a.days].reverse().map((d) => <tr key={d.date}><td>{t.date(d.date)}</td><td className="r num">{d.value.toLocaleString(t.locale)}</td></tr>)}</tbody></table>
          </details>
        </>
      )}
    </section>
  );
}

/** Grafik di kaki kartu akun, dengan nama angkanya dan hari tertingginya. */
function AccountTrend({ t, a, metric }: { t: T; a: SocialAccount; metric: Metric }) {
  const top = a.days.reduce((x, d) => (d.value > x.value ? d : x));
  return (
    <div className="soc-t">
      <p><span>{t(METRICS[metric])}</span>{top.value > 0 && <span>{t("Tertinggi", "Peak")} <b>{count(t, top.value)}</b>, {t.date(top.date)}</span>}</p>
      <TrendArea id={`tra-${a.id}`} days={a.days} fit={metric === "followers"} />
    </div>
  );
}

export default async function SocialPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  if (!maySeeSocial(user)) redirect("/");
  const sp = await searchParams;
  const conn = db();
  const status = socialStatus(conn);
  const admin = isSuperAdmin(user);
  const all = socialAccounts(conn, user);
  const keyOf = (a: SocialAccount) => (a.clientId === null ? "internal" : String(a.clientId));
  const groups = [...new Map(all.map((a) => [keyOf(a), a.client ?? "Internal Studio Narta"]))];
  const group = groups.find(([k]) => k === sp.klien)?.[0] ?? null;
  const shown = group ? all.filter((a) => keyOf(a) === group) : all;
  const one = shown.find((a) => String(a.id) === sp.akun) ?? null;
  const sort: PostSort = typeof sp.urut === "string" && Object.hasOwn(POST_SORTS, sp.urut) ? (sp.urut as PostSort) : "interaksi";
  const scope = one ? [one] : shown;
  const posts = socialPosts(conn, scope.map((a) => a.id), sort);
  const board = scheduleBoard(conn, scope.map((a) => a.id));
  const byId = new Map(all.map((a) => [a.id, a]));
  const totals = socialTotals(conn, scope);
  // Di bawah paket Gold tidak ada daftar konten; konten yang sempat tersimpan tetap tampil.
  const gold = plansPosts(status.plan);
  const postsKnown = totals.posts > 0 || (gold && scope.some((a) => a.statsAt && !a.postsError));
  const at = (over: { klien?: string | null; akun?: number | null; urut?: PostSort }) => {
    const q = new URLSearchParams();
    const k = over.klien === undefined ? group : over.klien;
    const id = over.akun === undefined ? (over.klien === undefined ? one?.id : null) : over.akun;
    const u = over.urut ?? sort;
    if (k) q.set("klien", k);
    if (id) q.set("akun", String(id));
    if (u !== "interaksi") q.set("urut", u);
    return `/media-sosial${q.size ? `?${q}` : ""}`;
  };
  const pairs = admin ? pairRows(conn) : [];
  const clients = admin ? socialClients(conn) : [];
  // Waktu pembaruan terakhir hanya ada di keterangan ikon sinkronisasi (permintaan Hans 2026-12-30).
  const syncLabel = status.running ? t("Memperbarui insight…", "Updating insights…")
    : t("Perbarui insight", "Refresh insights") + (status.syncedAt ? t(`, terakhir ${wib(status.syncedAt, t)} WIB`, `, last updated ${wib(status.syncedAt, t)} WIB`) : "");
  // Pesan yang sama untuk beberapa akun (mis. paket tidak mencakup) cukup ditulis sekali, dengan nama akunnya.
  const postErrors = [...Map.groupBy(scope.filter((a) => a.postsError), (a) => a.postsError!)];

  return (
    <>
      <PageHeader title={t("Media sosial", "Social media")} icon="trend" color="#ff2d55">
        {groups.length > 1 && <NavSelect icon="filter" active={group !== null} label={t("Filter klien", "Filter by client")} value={at({ akun: null })}
          options={[{ href: at({ klien: null }), label: t("Semua klien", "All clients") }, ...groups.map(([k, label]) => ({ href: at({ klien: k }), label }))]} />}
        {all.length > 0 && <Link className="btn ai small icx d-only" href={`/asisten?tanya=${encodeURIComponent(group && group !== "internal"
          ? t(`Bagaimana performa media sosial klien ${groups.find(([k]) => k === group)![1]} bulan ini, dan konten seperti apa yang sebaiknya dibuat berikutnya?`, `How is the social media of client ${groups.find(([k]) => k === group)![1]} performing this month, and what content should we make next?`)
          : t("Ringkas performa media sosial semua klien, dan sebutkan yang perlu diperhatikan.", "Summarize the social media performance of all clients, and point out what needs attention."))}`}><Icon name="sparkle" /><span className="icx-t">{t("Tanya Sora", "Ask Sora")}</span></Link>}
        {status.connected && all.length > 0 && <form action={refreshSocial}><Submit className={`icsel sync${status.running ? " run" : ""}`} disabled={status.running} aria-label={syncLabel} title={syncLabel}><Icon name="sync" /></Submit></form>}
        {all.length > 0 && <SocialTabs t={t} now="insight" waiting={listComments(conn, all, "menunggu", 0).total} />}
      </PageHeader>
      {status.running && <AutoRefresh ms={4000} />}
      <Flash searchParams={searchParams} />
      {status.error && <Toast on={status.syncedAt}>{t(status.error)}</Toast>}

      {all.length === 0 ? (
        <div className="panel">
          <Empty title={status.connected ? t("Belum ada akun yang ditampilkan", "No accounts shown yet") : t("Repliz belum terhubung", "Repliz is not connected")}>
            {admin ? (status.connected ? t("Pasangkan akun dengan klien di bawah ini.", "Pair accounts with clients below.") : <Link className="btn" href="/akun#repliz">{t("Hubungkan Repliz", "Connect Repliz")}</Link>) : t("Hubungi admin untuk menghubungkannya.", "Contact an admin to connect it.")}
          </Empty>
        </div>
      ) : (
        <>
          {!one && <section className="kpis fit" aria-label={t("Ringkasan", "Summary")}><SocialKpis t={t} totals={totals} posts={postsKnown} /></section>}
          {one ? <AccountDetail t={t} a={one} close={at({ akun: null })} /> : (
            <section className="soc" aria-label={t("Akun", "Accounts")}>
              {shown.map((a) => (
                <Link key={a.id} className="panel soc-a" href={at({ akun: a.id })} scroll={false} style={{ "--p": platformColor(a.platform) } as React.CSSProperties}>
                  <PlatformBadge platform={a.platform} name={platformName(a.platform)} />
                  <div className="soc-n">
                    <b>{handle(a)}</b>
                    <span>{platformName(a.platform)} · {a.client ?? "Internal Studio Narta"}</span>
                  </div>
                  {!a.connected ? <p className="overdue">{t("Terputus. Hubungkan ulang akun ini di Repliz.", "Disconnected. Reconnect this account in Repliz.")}</p>
                    : a.statsError ? <p className="overdue">{t(a.statsError)}</p>
                    : !STAT_PLATFORMS.has(a.platform) && <p className="muted">{t("Insight tidak tersedia untuk platform ini.", "Insights are not available for this platform.")}</p>}
                  {a.stats ? (
                    <dl>
                      <div><dt>{t("Pengikut", "Followers")}</dt><dd>{count(t, a.stats.followers)}{!!a.stats.gained && <small className={a.stats.gained > 0 ? "up" : "down"} title={t("Perubahan dalam 30 hari", "Change in 30 days")}>{signed(t, a.stats.gained)}</small>}</dd></div>
                      <div><dt>{t("Tayangan", "Views")}</dt><dd>{count(t, a.stats.views)}</dd></div>
                      <div><dt>{t("Interaksi", "Engagements")}</dt><dd>{count(t, a.stats.interactions)}</dd></div>
                    </dl>
                  ) : a.connected && !a.statsError && STAT_PLATFORMS.has(a.platform) && <p className="muted">{t("Menunggu insight pertama.", "Waiting for the first insights.")}</p>}
                  {a.metric && a.days.length > 1 && <AccountTrend t={t} a={a} metric={a.metric} />}
                </Link>
              ))}
            </section>
          )}
          {board.length > 0 && (
            <section className="panel" id="jadwal" aria-label={t("Jadwal unggah", "Scheduled posts")}>
              <h2>{t("Jadwal unggah", "Scheduled posts")}</h2>
              <table className="rt">
                <thead><tr><th>{t("Konten", "Post")}</th><th>{t("Akun", "Account")}</th><th>{t("Tayang (WIB)", "Publish time (WIB)")}</th><th>Status</th></tr></thead>
                <tbody>
                  {board.map((s) => {
                    const a = byId.get(s.account_id)!;
                    return (
                      <tr key={s.id}>
                        <td className="pri">{s.project_id ? <Link href={`/projects/${s.project_id}/konten?m=${s.month}&open=${s.content_id}`}>{s.idea}</Link> : s.idea}<div className="muted">{t(TYPES[s.type])}</div></td>
                        <td data-l={t("Akun", "Account")} className="nl">{handle(a)}<div className="muted">{platformName(a.platform)}</div></td>
                        <td data-l={t("Tayang (WIB)", "Publish time (WIB)")} className="nl num">{wibTime(s.publish_at, t)}</td>
                        <td data-l="Status" className="nl"><ScheduleTag t={t} status={s.status} />{s.post_url && <div><a href={s.post_url} target="_blank" rel="noreferrer">{t("Lihat unggahan", "View post")}</a></div>}{s.error && <div className={s.status === "gagal" ? "overdue" : "muted"}>{t(s.error)}</div>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          )}
          <section className="panel" aria-label={t("Konten 30 hari terakhir", "Posts from the last 30 days")}>
            <div className="ph2">
              <h2>{t("Konten 30 hari terakhir", "Posts from the last 30 days")}</h2>
              {posts.length > 1 && <nav className="seg" aria-label={t("Urutkan", "Sort by")}>{(Object.keys(SORTS) as PostSort[]).map((k) => <Link key={k} href={at({ urut: k })} scroll={false} aria-current={k === sort ? "page" : undefined}>{t(SORTS[k])}</Link>)}</nav>}
            </div>
            {postErrors.map(([e, list]) => <p key={e} className="overdue">{list.map((a) => `${handle(a)} (${platformName(a.platform)})`).join(", ")}: {t(e)}</p>)}
            {posts.length === 0 ? postErrors.length === 0 && <Empty title={gold ? t("Belum ada konten", "No posts yet") : t("Insight per konten memerlukan paket Repliz Gold", "Post insights require the Repliz Gold plan")} /> : (
              <table className="rt soc-p">
                <thead><tr><th>{t("Konten", "Post")}</th><th>{t("Akun", "Account")}</th><th>{t("Terbit", "Published")}</th><th className="r">{t("Tayangan", "Views")}</th><th className="r">{t("Suka", "Likes")}</th><th className="r">{t("Komentar", "Comments")}</th><th className="r">{t("Bagikan", "Shares")}</th><th className="r">{t("Simpan", "Saves")}</th><th className="r">{t("Interaksi", "Engagements")}</th></tr></thead>
                <tbody>
                  {posts.map((p) => {
                    const a = byId.get(p.account_id)!;
                    const text = p.caption ?? t("Tanpa caption", "No caption");
                    const cell = (label: string, n: number | null) => <td data-l={label} className={`r num${n === null ? " nil" : ""}`}>{count(t, n)}</td>;
                    return (
                      <tr key={p.id}>
                        <td className="pri"><div className="soc-c"><PostThumb src={p.thumbnail} video={p.type === "video" || p.type === "reel"} /><span>{p.url ? <a href={p.url} target="_blank" rel="noreferrer">{text}</a> : text}</span></div></td>
                        <td data-l={t("Akun", "Account")} className="nl">{handle(a)}<div className="muted">{platformName(a.platform)}{p.type && TYPES[p.type] ? ` · ${t(TYPES[p.type])}` : ""}</div></td>
                        <td data-l={t("Terbit", "Published")} className="nl num">{t.date(new Date(Date.parse(p.posted_at) + 7 * 3600_000).toISOString())}</td>
                        {cell(t("Tayangan", "Views"), p.views)}
                        {cell(t("Suka", "Likes"), p.likes)}
                        {cell(t("Komentar", "Comments"), p.comments)}
                        {cell(t("Bagikan", "Shares"), p.shares)}
                        {cell(t("Simpan", "Saves"), p.saves)}
                        {cell(t("Interaksi", "Engagements"), p.interactions)}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}

      {admin && pairs.length > 0 && (
        <details className="disc chev" open={all.length === 0}>
          <summary><Icon name="chevron" />{t("Akun dan klien", "Accounts and clients")}<span className="muted">{t(`${pairs.filter((p) => p.pair).length} dari ${pairs.length} akun ditampilkan`, `${pairs.filter((p) => p.pair).length} of ${pairs.length} ${plural(pairs.length, "account")} shown`)}</span></summary>
          <form className="disc-b" action={pairAccounts} key={pairs.map((p) => `${p.id}:${p.pair}`).join()}>
            <div className="soc-pair">
              {pairs.map((p) => (
                <label key={p.id}>
                  <span><b>{handle(p)}</b> <span className="muted">{platformName(p.platform)}</span></span>
                  <select name={`akun_${p.id}`} defaultValue={p.pair}>
                    <option value="">{t("Tidak ditampilkan", "Not shown")}</option>
                    <option value="internal">Internal Studio Narta</option>
                    {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
              ))}
            </div>
            <div className="actions"><Submit pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit></div>
          </form>
        </details>
      )}
    </>
  );
}

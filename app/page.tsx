import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { addDays, todayWIB } from "@/lib/util";
import { CONTENT_STATUSES, isKey } from "@/lib/config";
import { contentOfMonth, myOpenTasks, perDay, projectCards, teamProgress, upcomingTasks, weekOf } from "@/lib/dashboard";
import { monthItems, shiftMonth } from "@/lib/calendar";
import { listTodos } from "@/lib/todos";
import { pendingCount } from "@/lib/assistantChanges";
import { brandQueueCount } from "@/lib/brands";
import { mayDeleteProject } from "@/lib/projectDelete";
import { NotifSheet } from "@/lib/ui/NotifSheet";
import { PushCard } from "@/lib/ui/Push";
import { NavSelect } from "@/lib/ui/NavSelect";
import { ProjectCards, ProjectTabs } from "@/lib/ui/ProjectCards";
import { Spark } from "@/lib/ui/Spark";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Avatar, Named } from "@/lib/ui/Avatar";
import { avatarUrl } from "@/lib/avatars";
import type { SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { DueList } from "./DueList";
import { SocialKpis } from "@/lib/ui/SocialKpis";
import { plansPosts, socialAccounts, socialStatus, socialTotals } from "@/lib/social";
import { getT } from "@/lib/i18nServer";
import { plural } from "@/lib/i18n";

// Dashboard sengaja TANPA AI: "apa yang terlambat/menunggu" adalah query pasti,
// lebih cepat, gratis, dan tidak bisa berhalusinasi.
const PIPE = ["draf", "review_klien", "revisi", "disetujui", "terbit"] as const;
/** Proyek yang tampil di dashboard HP; sisanya di halaman Proyek. */
const MAX_CARDS = 3;

export default async function Dashboard({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const sp = await searchParams;
  const today = todayWIB();
  const conn = db();
  const scope = scopeOf(user);

  const team = teamProgress(conn, scope, today);
  const picRaw = typeof sp.pic === "string" ? Number(sp.pic) : NaN;
  const pic = team.find((m) => m.id === picRaw) ?? null;
  const tasks = upcomingTasks(conn, scope, addDays(today, 7), pic?.id ?? null);

  const month = today.slice(0, 7);
  const items = contentOfMonth(conn, scope, month);
  const csRaw = typeof sp.cs === "string" ? sp.cs : "";
  const cs = (PIPE as readonly string[]).includes(csRaw) && isKey(CONTENT_STATUSES, csRaw) ? csRaw : "review_klien";
  const count = (k: string) => items.filter((c) => c.status === k).length;
  const shown = items.filter((c) => c.status === cs);

  // Khusus HP: ringkasan per minggu/bulan dan kartu proyek (gambar referensi Hans 2026-12-23).
  const byMonth = sp.r === "bulan";
  const closed = sp.arsip === "1";
  const range = byMonth ? { from: `${month}-01`, to: addDays(`${shiftMonth(month, 1)}-01`, -1) } : weekOf(today);
  const inRange = (d: string | null) => !!d && d >= range.from && d <= range.to;
  const agenda = [...new Set([month, range.from.slice(0, 7), range.to.slice(0, 7)])].flatMap((mo) => monthItems(conn, { id: user.id, scope }, mo, today));
  const projects = { open: projectCards(conn, scope, false), closed: projectCards(conn, scope, true) };
  const mine = [...myOpenTasks(conn, user.id, scope), ...listTodos(conn, user.id).open];
  const mineLate = mine.filter((it) => it.due_date && it.due_date < today).length;
  const approvals = user.role === "admin" ? pendingCount(conn, user) + brandQueueCount(conn, user) : 0;
  // "Hari ini" = yang harus beres hari ini; publikasi konten masuk hitungan Jadwal.
  const dues = agenda.filter((it) => it.kind !== "content" && !it.done);
  const line = (dates: (string | null)[]) => perDay(dates, range.from, range.to);
  const tiles = [
    { key: "a", href: `/kalender?d=${today}`, n: dues.filter((it) => it.date === today).length, label: t("Hari ini", "Today"), aria: t("tenggat hari ini", "due today"), line: line(dues.map((it) => it.date)) },
    { key: "b", href: "/kalender", n: agenda.filter((it) => inRange(it.date)).length, label: t("Jadwal", "Schedule"), aria: byMonth ? t("agenda bulan ini", "agenda items this month") : t("agenda minggu ini", "agenda items this week"), line: line(agenda.map((it) => it.date)) },
    { key: "c", href: "/projects", n: projects.open.length, label: t("Proyek", "Projects"), aria: t("proyek aktif", "active projects"), line: line(projects.open.map((p) => p.created_on)) },
    { key: "d", href: "/tasks", n: mine.length, label: t("Tugas saya", "My tasks"), aria: t("tugas Anda yang belum selesai", "open tasks assigned to you"), line: line(mine.map((it) => it.due_date)) },
  ];

  const social = socialAccounts(conn, user, today);
  const socialSum = socialTotals(conn, social);

  const href = (p: { pic?: number | null; cs?: string; month?: boolean; closed?: boolean }) => {
    const q = new URLSearchParams();
    const pi = p.pic === undefined ? pic?.id : p.pic;
    if (pi != null) q.set("pic", String(pi));
    q.set("cs", p.cs ?? cs);
    if (p.month ?? byMonth) q.set("r", "bulan");
    if (p.closed ?? closed) q.set("arsip", "1");
    return `/?${q}`;
  };

  const tm = team.reduce((a, m) => ({ d: a.d + m.done, o: a.o + m.ongoing, l: a.l + m.late }), { d: 0, o: 0, l: 0 });
  const total = tm.d + tm.o + tm.l;
  const lateDue = tasks.filter((task) => task.due_date < today).length;
  const bar = (m: { d: number; o: number; l: number }) => {
    const task = m.d + m.o + m.l;
    return (
      <div className="t">
        {m.d > 0 && <i style={{ width: `${(m.d / task) * 100}%`, background: "var(--t-green)" }} />}
        {m.o > 0 && <i style={{ width: `${(m.o / task) * 100}%`, background: "var(--accent)" }} />}
        {m.l > 0 && <i className="hat" style={{ width: `${(m.l / task) * 100}%` }} />}
      </div>
    );
  };

  return (
    <>
      <PageHeader title="Dashboard" icon="dashboard" color="#0071e3"
        sub={t.day(today)} />

      <header className="hello m-only">
        <h1 className="sr">Dashboard</h1>
        <Link href="/akun" aria-label={t("Akun", "Account")}><Avatar name={user.name} photo={avatarUrl(user.id, user.avatar)} size={44} /></Link>
        <p><span>{t("Selamat datang", "Welcome")}</span><b>{user.name}</b></p>
        <NotifSheet late={mineLate} approvals={approvals} />
      </header>
      <PushCard />
      {/* Persetujuan tidak ada di menu (Hans 2026-12-29); di HP jalannya lewat lonceng. */}
      {approvals > 0 && <Link href="/persetujuan" className="alert note d-only"><Icon name="check" />{t(`${approvals} usulan menunggu persetujuan Anda`, `${approvals} ${plural(approvals, "suggestion")} awaiting your approval`)}<Icon name="arrowRight" /></Link>}
      <section className="m-only" aria-labelledby="ov-h">
        <div className="sec-h">
          <h2 id="ov-h">{t("Ringkasan", "Overview")}</h2>
          <NavSelect label={t("Rentang waktu", "Time range")} value={href({})} options={[{ href: href({ month: false }), label: t("Minggu ini", "This week") }, { href: href({ month: true }), label: t("Bulan ini", "This month") }]} />
        </div>
        <div className="tiles">
          {tiles.map((it) => <Link key={it.key} href={it.href} className={`tile t-${it.key}`} aria-label={`${it.label}: ${it.n} ${it.aria}`}><b>{it.n}</b><Spark values={it.line} /><span>{it.label}</span><Icon name="chevron" /></Link>)}
        </div>
      </section>
      <section className="m-only" aria-labelledby="pj-h">
        <div className="sec-h">
          <h2 id="pj-h">{t("Proyek", "Projects")}</h2>
          <Link href={closed ? "/projects?arsip=1" : "/projects"}>{t("Lihat semua", "See all")}<Icon name="chevron" /></Link>
        </div>
        <ProjectTabs t={t} closed={closed} open={projects.open.length} archived={projects.closed.length} href={(a) => href({ closed: a })} />
        <ProjectCards t={t} rows={(closed ? projects.closed : projects.open).slice(0, MAX_CARDS)} mayDelete={mayDeleteProject(user)} empty={closed ? t("Belum ada proyek di arsip", "No archived projects") : t("Belum ada proyek aktif", "No active projects")} />
      </section>

      <section className="kpis d-only" aria-label={t("Ringkasan", "Summary")}>
        <a className="kpi" href="#dd" style={{ "--c": "var(--t-blue)", "--i": "#0071e3" } as React.CSSProperties}>
          <span className="kpi-l"><Icon name="calendar" />{t("Tenggat 7 hari ke depan", "Due in the next 7 days")}</span>
          <b className="kpi-v">{tasks.length}</b>
          <span className="kpi-s" style={lateDue ? ({ "--c": "var(--warn)" } as React.CSSProperties) : undefined}>{lateDue ? t(`${lateDue} terlambat`, `${lateDue} overdue`) : t("Sesuai jadwal", "On schedule")}</span>
        </a>
        <div className="kpi" style={{ "--c": "var(--t-green)" } as React.CSSProperties}>
          <span className="kpi-l"><Icon name="check" />{t("Tugas selesai", "Completed tasks")}</span>
          <b className="kpi-v">{total ? Math.round((tm.d / total) * 100) : 0}<small>%</small></b>
          <div className="kpi-bar" aria-hidden="true"><i style={{ width: `${total ? (tm.d / total) * 100 : 0}%` }} /></div>
          <span className="kpi-s">{tm.d}{t(" dari ", " of ")}{total}{t(" tugas", total === 1 ? " task" : " tasks")}</span>
        </div>
        <div className={`kpi${tm.l ? " warn" : ""}`} style={{ "--c": tm.l ? "var(--warn)" : "var(--t-gray)", "--i": tm.l ? "var(--warn)" : "#28a745" } as React.CSSProperties}>
          <span className="kpi-l"><Icon name="tasks" />{t("Tugas terlambat", "Overdue tasks")}</span>
          <b className="kpi-v">{tm.l}</b>
          <span className="kpi-s">{tm.o}{t(" sedang berjalan", " in progress")}</span>
        </div>
        <div className="kpi" style={{ "--c": "#5856d6" } as React.CSSProperties}>
          <span className="kpi-l"><Icon name="post" />{t("Konten bulan ini", "Content this month")}</span>
          <b className="kpi-v">{items.length}</b>
          <span className="kpi-s" style={{ "--c": "var(--t-orange)" } as React.CSSProperties}>{count("review_klien")}{t(" menunggu tinjauan klien", " awaiting client review")}</span>
        </div>
      </section>

      <div className="grid2 eq">
        <div className="panel" id="dd">
          <div className="dt">
            <h2>{t("Tenggat minggu ini", "Due this week")}</h2>
            {pic && <span className="chipx"><Named name={pic.name} photo={avatarUrl(pic.id, pic.avatar)} /><Link href={href({ pic: null })} scroll={false} aria-label={t(`Hapus filter ${pic.name}`, `Clear filter: ${pic.name}`)}>×</Link></span>}
          </div>
          <DueList cut key={pic?.id ?? 0} tasks={tasks} today={today} empty={pic ? t(`${pic.name} tidak memiliki tenggat minggu ini`, `${pic.name} has nothing due this week`) : t("Tidak ada tenggat minggu ini", "Nothing due this week")} />
        </div>

        <div className="panel">
          <h2>{t("Progres tim", "Team progress")}</h2>
          <div className="legend">
            <span><i style={{ background: "var(--t-green)" }} />{t("Selesai ", "Completed ")}{tm.d}</span>
            <span><i style={{ background: "var(--accent)" }} />{t("Berjalan ", "In progress ")}{tm.o}</span>
            <span><i className="hat" style={{ width: 14, height: 8, borderRadius: "var(--radius-full)" }} />{t("Terlambat ", "Overdue ")}{tm.l}</span>
          </div>
          <div style={{ marginTop: 8 }}>
            <div className="pr tot"><span>{t("Seluruh tim", "Whole team")}</span>{total ? bar({ d: tm.d, o: tm.o, l: tm.l }) : <div className="t" />}<span className="n">{tm.d}/{total}</span></div>
            {team.map((m) => {
              const n = m.done + m.ongoing + m.late;
              return (
                <Link key={m.id} className="pr" href={href({ pic: pic?.id === m.id ? null : m.id })} scroll={false} aria-pressed={pic?.id === m.id}
                  aria-label={t(`${m.name}: ${m.done} selesai, ${m.ongoing} berjalan, ${m.late} terlambat`, `${m.name}: ${m.done} completed, ${m.ongoing} in progress, ${m.late} overdue`)}>
                  <Named name={m.name} photo={avatarUrl(m.id, m.avatar)} />{n ? bar({ d: m.done, o: m.ongoing, l: m.late }) : <div className="t" />}<span className="n">{m.done}/{n}</span>
                </Link>
              );
            })}
          </div>
        </div>
      </div>

      {social.some((a) => a.stats) && (
        <section aria-labelledby="ms-h">
          <div className="sec-h">
            <h2 id="ms-h">{t("Media sosial", "Social media")}</h2>
            <Link href="/media-sosial">{t("Lihat semua", "See all")}<Icon name="chevron" /></Link>
          </div>
          <div className="kpis fit"><SocialKpis t={t} totals={socialSum} posts={socialSum.posts > 0 || (plansPosts(socialStatus(conn).plan) && social.some((a) => a.statsAt && !a.postsError))} /></div>
        </section>
      )}

      <div className="panel">
        <h2>{t("Konten ", "Content: ")}{t.month(month)}</h2>
        <div className={`pipe${items.length ? " sel" : ""}`}>
          {PIPE.filter((k) => count(k) > 0).map((k) => (
            <Link key={k} href={href({ cs: k })} scroll={false} className={`st-${k}${k === cs ? " on" : ""}`} style={{ flex: count(k) }} title={`${t(CONTENT_STATUSES[k])}: ${count(k)}`} aria-label={`${t(CONTENT_STATUSES[k])}: ${count(k)}`} />
          ))}
        </div>
        <div className="chips2">
          {PIPE.map((k) => (
            <Link key={k} href={href({ cs: k })} scroll={false} className={`cs st-${k}`} aria-pressed={cs === k}><span>{t(CONTENT_STATUSES[k])}</span> <b>{count(k)}</b></Link>
          ))}
        </div>
        {shown.length === 0 ? <Empty title={items.length ? t(`Tidak ada konten dengan status ini`, `No content with this status`) : t("Belum ada konten bulan ini", "No content this month")} /> : (
          <table className="rt">
            <thead><tr><th>{t("Tanggal", "Date")}</th><th>{t("Klien", "Client")}</th><th>{t("Konten", "Content")}</th><th>Platform</th></tr></thead>
            <tbody>
              {shown.map((c, i) => (
                <tr key={i}>
                  <td data-l={t("Tanggal", "Date")} className="nl num">{t.date(c.publish_date)}</td>
                  <td data-l={t("Klien", "Client")} className="nl"><Link className="nmlink" href={`/projects/${c.pid}/konten?m=${month}`}><Named name={c.client} square /></Link></td>
                  <td className="pri">{c.idea}</td>
                  <td data-l="Platform" className="nl">{c.platform}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

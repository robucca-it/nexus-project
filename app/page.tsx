import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { addDays, todayWIB } from "@/lib/util";
import { CONTENT_STATUSES, isKey } from "@/lib/config";
import { contentOfMonth, teamProgress, upcomingTasks } from "@/lib/dashboard";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Named } from "@/lib/ui/Avatar";
import { avatarUrl } from "@/lib/avatars";
import type { SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { DueList } from "./DueList";
import { getT } from "@/lib/i18nServer";

// Dashboard sengaja TANPA AI: "apa yang terlambat/menunggu" adalah query pasti,
// lebih cepat, gratis, dan tidak bisa berhalusinasi.
const PIPE = ["draf", "review_klien", "revisi", "disetujui", "terbit"] as const;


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

  const href = (p: { pic?: number | null; cs?: string }) => {
    const q = new URLSearchParams();
    const pi = p.pic === undefined ? pic?.id : p.pic;
    if (pi != null) q.set("pic", String(pi));
    q.set("cs", p.cs ?? cs);
    return `/?${q}`;
  };

  const tm = team.reduce((a, m) => ({ d: a.d + m.done, o: a.o + m.ongoing, l: a.l + m.late }), { d: 0, o: 0, l: 0 });
  const total = tm.d + tm.o + tm.l;
  const lateDue = tasks.filter((task) => task.due_date < today).length;
  const bar = (m: { d: number; o: number; l: number }) => {
    const task = m.d + m.o + m.l;
    return (
      <div className="t">
        {m.d > 0 && <i style={{ width: `${(m.d / task) * 100}%`, background: "#34c759" }} />}
        {m.o > 0 && <i style={{ width: `${(m.o / task) * 100}%`, background: "var(--accent)" }} />}
        {m.l > 0 && <i className="hat" style={{ width: `${(m.l / task) * 100}%` }} />}
      </div>
    );
  };

  return (
    <>
      <PageHeader title="Dashboard" icon="dashboard" color="#0071e3"
        sub={t.day(today)} />

      <section className="kpis" aria-label={t("Ringkasan", "Summary")}>
        <a className="kpi" href="#dd" style={{ "--c": "#0071e3" } as React.CSSProperties}>
          <span className="kpi-l"><Icon name="calendar" />{t("Tenggat 7 hari ke depan", "Due in the next 7 days")}</span>
          <b className="kpi-v">{tasks.length}</b>
          <span className="kpi-s" style={lateDue ? ({ "--c": "var(--warn)" } as React.CSSProperties) : undefined}>{lateDue ? t(`${lateDue} terlambat`, `${lateDue} overdue`) : t("Sesuai jadwal", "On schedule")}</span>
        </a>
        <div className="kpi" style={{ "--c": "#34c759" } as React.CSSProperties}>
          <span className="kpi-l"><Icon name="check" />{t("Tugas selesai", "Completed tasks")}</span>
          <b className="kpi-v">{total ? Math.round((tm.d / total) * 100) : 0}<small>%</small></b>
          <div className="kpi-bar" aria-hidden="true"><i style={{ width: `${total ? (tm.d / total) * 100 : 0}%` }} /></div>
          <span className="kpi-s">{tm.d}{t(" dari ", " of ")}{total}{t(" tugas", total === 1 ? " task" : " tasks")}</span>
        </div>
        <div className={`kpi${tm.l ? " warn" : ""}`} style={{ "--c": tm.l ? "var(--warn)" : "#8e8e93" } as React.CSSProperties}>
          <span className="kpi-l"><Icon name="tasks" />{t("Tugas terlambat", "Overdue tasks")}</span>
          <b className="kpi-v">{tm.l}</b>
          <span className="kpi-s">{tm.o}{t(" sedang berjalan", " in progress")}</span>
        </div>
        <div className="kpi" style={{ "--c": "#5856d6" } as React.CSSProperties}>
          <span className="kpi-l"><Icon name="post" />{t("Konten bulan ini", "Content this month")}</span>
          <b className="kpi-v">{items.length}</b>
          <span className="kpi-s" style={{ "--c": "#ff9500" } as React.CSSProperties}>{count("review_klien")}{t(" menunggu tinjauan klien", " awaiting client review")}</span>
        </div>
      </section>

      <div className="grid2 eq">
        <div className="panel" id="dd">
          <div className="dt">
            <h2>{t("Tenggat minggu ini", "Due this week")}</h2>
            {pic && <span className="chipx"><Named name={pic.name} photo={avatarUrl(pic.id, pic.avatar)} /><Link href={href({ pic: null })} aria-label={t(`Hapus filter ${pic.name}`, `Clear filter: ${pic.name}`)}>×</Link></span>}
          </div>
          <DueList key={pic?.id ?? 0} tasks={tasks} today={today} empty={pic ? t(`${pic.name} tidak memiliki tenggat minggu ini`, `${pic.name} has nothing due this week`) : t("Tidak ada tenggat minggu ini", "Nothing due this week")} />
        </div>

        <div className="panel">
          <h2>{t("Progres tim", "Team progress")}</h2>
          <div className="legend">
            <span><i style={{ background: "#34c759" }} />{t("Selesai ", "Completed ")}{tm.d}</span>
            <span><i style={{ background: "var(--accent)" }} />{t("Berjalan ", "In progress ")}{tm.o}</span>
            <span><i className="hat" style={{ width: 14, height: 8, borderRadius: 99 }} />{t("Terlambat ", "Overdue ")}{tm.l}</span>
          </div>
          <div style={{ marginTop: 8 }}>
            <div className="pr tot"><span>{t("Seluruh tim", "Whole team")}</span>{total ? bar({ d: tm.d, o: tm.o, l: tm.l }) : <div className="t" />}<span className="n">{tm.d}/{total}</span></div>
            {team.map((m) => {
              const n = m.done + m.ongoing + m.late;
              return (
                <Link key={m.id} className="pr" href={href({ pic: pic?.id === m.id ? null : m.id })} aria-pressed={pic?.id === m.id}
                  aria-label={t(`${m.name}: ${m.done} selesai, ${m.ongoing} berjalan, ${m.late} terlambat`, `${m.name}: ${m.done} completed, ${m.ongoing} in progress, ${m.late} overdue`)}>
                  <Named name={m.name} photo={avatarUrl(m.id, m.avatar)} />{n ? bar({ d: m.done, o: m.ongoing, l: m.late }) : <div className="t" />}<span className="n">{m.done}/{n}</span>
                </Link>
              );
            })}
          </div>
        </div>
      </div>

      <div className="panel">
        <h2>{t("Konten ", "Content: ")}{t.month(month)}</h2>
        <div className={`pipe${items.length ? " sel" : ""}`}>
          {PIPE.filter((k) => count(k) > 0).map((k) => (
            <Link key={k} href={href({ cs: k })} className={`st-${k}${k === cs ? " on" : ""}`} style={{ flex: count(k) }} title={`${t(CONTENT_STATUSES[k])}: ${count(k)}`} aria-label={`${t(CONTENT_STATUSES[k])}: ${count(k)}`} />
          ))}
        </div>
        <div className="chips2">
          {PIPE.map((k) => (
            <Link key={k} href={href({ cs: k })} className={`cs st-${k}`} aria-pressed={cs === k}><span>{t(CONTENT_STATUSES[k])}</span> <b>{count(k)}</b></Link>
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

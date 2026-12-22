import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { addDays, fmtDate as fmt, todayWIB } from "@/lib/util";
import { CONTENT_STATUSES, isKey } from "@/lib/config";
import { contentOfMonth, teamProgress, upcomingTasks } from "@/lib/dashboard";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { Named } from "@/lib/ui/Avatar";
import { avatarUrl } from "@/lib/avatars";
import type { SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";

// Dashboard sengaja TANPA AI: "apa yang terlambat/menunggu" adalah query pasti,
// lebih cepat, gratis, dan tidak bisa berhalusinasi.
const PIPE = ["draf", "review_klien", "revisi", "disetujui", "terbit"] as const;

const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });

export default async function Dashboard({ searchParams }: { searchParams: SearchParams }) {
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
  const lateDue = tasks.filter((t) => t.due_date < today).length;
  const bar = (m: { d: number; o: number; l: number }) => {
    const t = m.d + m.o + m.l;
    return (
      <div className="t">
        {m.d > 0 && <i style={{ width: `${(m.d / t) * 100}%`, background: "#34c759" }} />}
        {m.o > 0 && <i style={{ width: `${(m.o / t) * 100}%`, background: "var(--accent)" }} />}
        {m.l > 0 && <i className="hat" style={{ width: `${(m.l / t) * 100}%` }} />}
      </div>
    );
  };

  return (
    <>
      <PageHeader title="Dashboard" icon="dashboard" color="#0071e3"
        sub={new Date(`${today}T00:00:00Z`).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })} />

      <section className="kpis" aria-label="Ringkasan">
        <a className="kpi" href="#dd" style={{ "--c": "#0071e3" } as React.CSSProperties}>
          <span className="kpi-l"><Icon name="calendar" />Deadline 7 hari</span>
          <b className="kpi-v">{tasks.length}</b>
          <span className="kpi-s" style={lateDue ? ({ "--c": "var(--warn)" } as React.CSSProperties) : undefined}>{lateDue ? `${lateDue} udah telat` : "Aman semua"}</span>
        </a>
        <div className="kpi" style={{ "--c": "#34c759" } as React.CSSProperties}>
          <span className="kpi-l"><Icon name="check" />Tugas selesai</span>
          <b className="kpi-v">{total ? Math.round((tm.d / total) * 100) : 0}<small>%</small></b>
          <div className="kpi-bar" aria-hidden="true"><i style={{ width: `${total ? (tm.d / total) * 100 : 0}%` }} /></div>
          <span className="kpi-s">{tm.d} dari {total} tugas</span>
        </div>
        <div className={`kpi${tm.l ? " warn" : ""}`} style={{ "--c": tm.l ? "var(--warn)" : "#8e8e93" } as React.CSSProperties}>
          <span className="kpi-l"><Icon name="tasks" />Tugas telat</span>
          <b className="kpi-v">{tm.l}</b>
          <span className="kpi-s">{tm.o} lagi on progress</span>
        </div>
        <div className="kpi" style={{ "--c": "#5856d6" } as React.CSSProperties}>
          <span className="kpi-l"><Icon name="post" />Konten bulan ini</span>
          <b className="kpi-v">{items.length}</b>
          <span className="kpi-s" style={{ "--c": "#ff9500" } as React.CSSProperties}>{count("review_klien")} nunggu review klien</span>
        </div>
      </section>

      <div className="grid2 eq">
        <div className="panel" id="dd">
          <div className="dt">
            <h2>Deadline minggu ini</h2>
            {pic && <span className="chipx"><Named name={pic.name} photo={avatarUrl(pic.id, pic.avatar)} /><Link href={href({ pic: null })} aria-label={`Hapus filter ${pic.name}`}>×</Link></span>}
          </div>
          {tasks.length === 0 ? <Empty title={pic ? `${pic.name} nggak ada deadline minggu ini` : "Nggak ada deadline minggu ini"} /> : (
            <table className="rt">
              <thead><tr><th>Deadline</th><th>Klien</th><th>Tugas</th><th>PIC</th></tr></thead>
              <tbody>
                {tasks.map((t) => {
                  const late = t.due_date < today;
                  return (
                    <tr key={t.id}>
                      <td data-l="Deadline" className={`nl num${late ? " overdue" : ""}`}>{fmt(t.due_date)}{late ? " · telat" : ""}</td>
                      <td data-l="Klien" className="nl"><Link className="nmlink" href={`/projects/${t.pid}`}><Named name={t.client} square /></Link></td>
                      <td className="pri">{t.title}</td>
                      <td data-l="PIC" className="nl">{t.assignee ? <Named name={t.assignee} photo={avatarUrl(t.assignee_id, t.assignee_avatar)} /> : <span className="muted">belum ada</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="panel">
          <h2>Progress tim</h2>
          <div className="legend">
            <span><i style={{ background: "#34c759" }} />Selesai {tm.d}</span>
            <span><i style={{ background: "var(--accent)" }} />On progress {tm.o}</span>
            <span><i className="hat" style={{ width: 14, height: 8, borderRadius: 99 }} />Telat {tm.l}</span>
          </div>
          <div style={{ marginTop: 8 }}>
            <div className="pr tot"><span>Seluruh tim</span>{total ? bar({ d: tm.d, o: tm.o, l: tm.l }) : <div className="t" />}<span className="n">{tm.d}/{total}</span></div>
            {team.map((m) => {
              const n = m.done + m.ongoing + m.late;
              return (
                <Link key={m.id} className="pr" href={href({ pic: pic?.id === m.id ? null : m.id })} aria-pressed={pic?.id === m.id}
                  aria-label={`${m.name}: ${m.done} selesai, ${m.ongoing} on progress, ${m.late} telat`}>
                  <Named name={m.name} photo={avatarUrl(m.id, m.avatar)} />{n ? bar({ d: m.done, o: m.ongoing, l: m.late }) : <div className="t" />}<span className="n">{m.done}/{n}</span>
                </Link>
              );
            })}
          </div>
        </div>
      </div>

      <div className="panel">
        <h2>Konten {monthName(month)}</h2>
        <div className={`pipe${items.length ? " sel" : ""}`}>
          {PIPE.filter((k) => count(k) > 0).map((k) => (
            <Link key={k} href={href({ cs: k })} className={`st-${k}${k === cs ? " on" : ""}`} style={{ flex: count(k) }} title={`${CONTENT_STATUSES[k]}: ${count(k)}`} aria-label={`${CONTENT_STATUSES[k]}: ${count(k)}`} />
          ))}
        </div>
        <div className="chips2">
          {PIPE.map((k) => (
            <Link key={k} href={href({ cs: k })} className={`cs st-${k}`} aria-pressed={cs === k}><span>{CONTENT_STATUSES[k]}</span> <b>{count(k)}</b></Link>
          ))}
        </div>
        {shown.length === 0 ? <Empty title={items.length ? `Nggak ada konten ${CONTENT_STATUSES[cs].toLowerCase()}` : "Belum ada konten bulan ini"} /> : (
          <table className="rt">
            <thead><tr><th>Tanggal</th><th>Klien</th><th>Konten</th><th>Platform</th></tr></thead>
            <tbody>
              {shown.map((c, i) => (
                <tr key={i}>
                  <td data-l="Tanggal" className="nl num">{fmt(c.publish_date)}</td>
                  <td data-l="Klien" className="nl"><Link className="nmlink" href={`/projects/${c.pid}/konten?m=${month}`}><Named name={c.client} square /></Link></td>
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

import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { isMonth, monthItems, monthWeeks, shiftMonth, type CalItem, type CalKind } from "@/lib/calendar";
import { todayWIB } from "@/lib/util";
import { type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader } from "@/lib/ui/Page";

export const metadata = { title: "Kalender · Narta Dev" };

const KINDS: Record<CalKind, string> = { deadline: "Tenggat proyek", task: "Tugas", content: "Konten terbit", todo: "To-do pribadi" };
const DAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
// Jumlah butir yang tampil per hari di tampilan kisi; sisanya di balik "+N lagi" (tetap tampil penuh di HP).
const MAX_PER_DAY = 4;

const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

function Item({ it }: { it: CalItem }) {
  const state = it.done ? "selesai" : it.late ? "terlambat" : "";
  return (
    <Link href={it.href} className={`cal-it k-${it.kind}${it.done ? " done" : ""}${it.late ? " late" : ""}`} title={`${KINDS[it.kind]}: ${it.title} (${it.sub})${state ? `, ${state}` : ""}`}>
      <span className="t">{it.title}</span>
      <span className="s">{it.sub}{it.late ? " · terlambat" : ""}</span>
    </Link>
  );
}

export default async function CalendarPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const today = todayWIB();
  const month = isMonth(sp.m) ? sp.m : today.slice(0, 7);
  const mine = sp.saya === "1";
  const items = monthItems(db(), { id: user.id, scope: scopeOf(user) }, month, today, mine);
  const byDate = new Map<string, CalItem[]>();
  for (const it of items) byDate.set(it.date, [...(byDate.get(it.date) ?? []), it]);
  const url = (m: string, saya = mine) => `/kalender?m=${m}${saya ? "&saya=1" : ""}`;
  const late = items.filter((i) => i.late).length;
  return (
    <>
      <PageHeader title="Kalender" icon="calendar" color="#ff3b30" sub={`${monthName(month)} · ${items.length} butir${late ? `, ${late} terlambat` : ""}`}>
        <div className="chipx" role="group" aria-label="Pindah bulan">
          <Link href={url(shiftMonth(month, -1))} aria-label="Bulan sebelumnya" title="Bulan sebelumnya"><Icon name="back" /></Link>
          <Link href={url(today.slice(0, 7))} className="now">Bulan ini</Link>
          <Link href={url(shiftMonth(month, 1))} aria-label="Bulan berikutnya" title="Bulan berikutnya"><Icon name="chevron" /></Link>
        </div>
      </PageHeader>
      <div className="cal-bar">
        <nav className="seg" aria-label="Saring kalender">
          <Link href={url(month, false)} aria-current={mine ? undefined : "page"}>Semua</Link>
          <Link href={url(month, true)} aria-current={mine ? "page" : undefined}>Saya saja</Link>
        </nav>
        <ul className="cal-legend" aria-label="Arti warna">
          {(Object.keys(KINDS) as CalKind[]).filter((k) => !mine || k === "task" || k === "todo").map((k) => <li key={k} className={`k-${k}`}>{KINDS[k]}</li>)}
        </ul>
      </div>
      <div className="panel cal-wrap">
        {items.length === 0 && <div className="cal-none"><Empty title="Tidak ada jadwal bulan ini">{mine ? "Tugas yang ditugaskan kepada Anda dan to-do pribadi bertanggal muncul di sini." : "Tenggat tugas, jadwal terbit konten, tenggat proyek, dan to-do pribadi bertanggal muncul di sini."}</Empty></div>}
        <div className="cal" role="grid" aria-label={`Kalender ${monthName(month)}`}>
          <div className="cal-head" role="row">{DAYS.map((d) => <span key={d} role="columnheader">{d}</span>)}</div>
          {monthWeeks(month).map((week) => (
            <div className="cal-week" role="row" key={week[0].date}>
              {week.map((day) => {
                const list = day.inMonth ? byDate.get(day.date) ?? [] : [];
                const cls = `cal-day${day.inMonth ? "" : " out"}${day.date === today ? " today" : ""}${list.length ? "" : " none"}`;
                return (
                  <div className={cls} role="gridcell" key={day.date} aria-label={dayLabel(day.date)}>
                    <span className="d" aria-hidden="true"><b>{Number(day.date.slice(8))}</b><i>{dayLabel(day.date)}</i></span>
                    {list.slice(0, MAX_PER_DAY).map((it, i) => <Item key={i} it={it} />)}
                    {/* Kotak centang tersembunyi + label: buka-tutup tanpa JavaScript, dan di HP semua butir selalu tampil. */}
                    {list.length > MAX_PER_DAY && (
                      <>
                        <input type="checkbox" className="cal-toggle sr" id={`more-${day.date}`} aria-label={`Tampilkan ${list.length - MAX_PER_DAY} butir lagi pada ${dayLabel(day.date)}`} />
                        <label className="cal-more" htmlFor={`more-${day.date}`}>+{list.length - MAX_PER_DAY} lagi</label>
                        <div className="cal-extra">{list.slice(MAX_PER_DAY).map((it, i) => <Item key={i} it={it} />)}</div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

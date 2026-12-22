import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { isMonth, monthItems, monthWeeks, shiftMonth, type CalItem, type CalKind } from "@/lib/calendar";
import { todayWIB } from "@/lib/util";
import { type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { Empty, PageHeader } from "@/lib/ui/Page";
import { getT, pageTitle } from "@/lib/i18nServer";
import { m, type T, plural } from "@/lib/i18n";

export const generateMetadata = pageTitle(m("Kalender", "Calendar"));

const KINDS: Record<CalKind, string> = { deadline: m("Tenggat proyek", "Project due dates"), task: m("Tugas", "Tasks"), content: m("Publikasi konten", "Content publishing"), todo: m("Tugas pribadi", "Personal tasks") };
const DAYS = [m("Sen", "Mon"), m("Sel", "Tue"), m("Rab", "Wed"), m("Kam", "Thu"), m("Jum", "Fri"), m("Sab", "Sat"), m("Min", "Sun")];
// Jumlah butir yang tampil per hari di tampilan kisi; sisanya di balik "+N lagi" (tetap tampil penuh di HP).
const MAX_PER_DAY = 4;

function Item({ it, t }: { it: CalItem; t: T }) {
  const state = it.done ? t("selesai", "completed") : it.late ? t("terlambat", "overdue") : "";
  const sub = t(it.sub);
  return (
    <Link href={it.href} className={`cal-it k-${it.kind}${it.done ? " done" : ""}${it.late ? " late" : ""}`} title={`${t(KINDS[it.kind])}: ${t(it.title)} (${sub})${state ? `, ${state}` : ""}`}>
      <span className="t">{t(it.title)}</span>
      <span className="s">{sub}{it.late ? t(" · terlambat", " · overdue") : ""}</span>
    </Link>
  );
}

export default async function CalendarPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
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
      <PageHeader title={t("Kalender", "Calendar")} icon="calendar" color="#ff3b30" sub={t(`${t.month(month)} · ${items.length} agenda${late ? `, ${late} terlambat` : ""}`, `${t.month(month)} · ${items.length} ${plural(items.length, "item")}${late ? `, ${late} overdue` : ""}`)}>
        <div className="chipx" role="group" aria-label={t("Pindah bulan", "Change month")}>
          <Link href={url(shiftMonth(month, -1))} aria-label={t("Bulan sebelumnya", "Previous month")} title={t("Bulan sebelumnya", "Previous month")}><Icon name="back" /></Link>
          <Link href={url(today.slice(0, 7))} className="now">{t("Bulan ini", "This month")}</Link>
          <Link href={url(shiftMonth(month, 1))} aria-label={t("Bulan berikutnya", "Next month")} title={t("Bulan berikutnya", "Next month")}><Icon name="chevron" /></Link>
        </div>
      </PageHeader>
      <div className="cal-bar">
        <nav className="seg" aria-label={t("Saring kalender", "Filter calendar")}>
          <Link href={url(month, false)} aria-current={mine ? undefined : "page"}>{t("Semua", "All")}</Link>
          <Link href={url(month, true)} aria-current={mine ? "page" : undefined}>{t("Milik saya", "Mine")}</Link>
        </nav>
        <ul className="cal-legend" aria-label={t("Keterangan warna", "Color legend")}>
          {(Object.keys(KINDS) as CalKind[]).filter((k) => !mine || k === "task" || k === "todo").map((k) => <li key={k} className={`k-${k}`}>{t(KINDS[k])}</li>)}
        </ul>
      </div>
      <div className="panel cal-wrap">
        {items.length === 0 && <div className="cal-none"><Empty title={t("Tidak ada agenda bulan ini", "Nothing scheduled this month")} /></div>}
        <div className="cal" role="grid" aria-label={t(`Kalender ${t.month(month)}`, `${t.month(month)} calendar`)}>
          <div className="cal-head" role="row">{DAYS.map((d) => <span key={d} role="columnheader">{t(d)}</span>)}</div>
          {monthWeeks(month).map((week) => (
            <div className="cal-week" role="row" key={week[0].date}>
              {week.map((day) => {
                const list = day.inMonth ? byDate.get(day.date) ?? [] : [];
                const cls = `cal-day${day.inMonth ? "" : " out"}${day.date === today ? " today" : ""}${list.length ? "" : " none"}`;
                return (
                  <div className={cls} role="gridcell" key={day.date} aria-label={t.day(day.date, false)}>
                    <span className="d" aria-hidden="true"><b>{Number(day.date.slice(8))}</b><i>{t.day(day.date, false)}</i></span>
                    {list.slice(0, MAX_PER_DAY).map((it, i) => <Item key={i} it={it} t={t} />)}
                    {/* Kotak centang tersembunyi + label: buka-tutup tanpa JavaScript, dan di HP semua butir selalu tampil. */}
                    {list.length > MAX_PER_DAY && (
                      <>
                        <input type="checkbox" className="cal-toggle sr" id={`more-${day.date}`} aria-label={t(`+${list.length - MAX_PER_DAY} lainnya, ${t.day(day.date, false)}`, `+${list.length - MAX_PER_DAY} more, ${t.day(day.date, false)}`)} />
                        <label className="cal-more" htmlFor={`more-${day.date}`}>+{list.length - MAX_PER_DAY}{t(" lainnya", " more")}</label>
                        <div className="cal-extra">{list.slice(MAX_PER_DAY).map((it, i) => <Item key={i} it={it} t={t} />)}</div>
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

"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { KIND_LABEL, dayLabel, monthWeeks, shiftMonth, type CalItem, type CalKind } from "@/lib/calendar";
import { fmtDate } from "@/lib/util";
import { Icon, type IconName } from "@/lib/ui/Icon";
import { Empty } from "@/lib/ui/Page";

const DAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
// Centang hanya untuk yang sudah selesai, supaya tugas terbuka tidak terlihat beres.
const ICONS: Record<CalKind, IconName> = { deadline: "projects", task: "clock", content: "post", todo: "account" };

/** Titik di bawah tanggal, maksimal 3 warna: telat dulu, lalu per jenis, yang sudah beres terakhir. */
function dots(items: CalItem[]): string[] {
  const all = new Set(items.map((i) => (i.late ? "late" : i.done ? "done" : `k-${i.kind}`)));
  const rank = (c: string) => (c === "late" ? 0 : c === "done" ? 2 : 1);
  return [...all].sort((a, b) => rank(a) - rank(b)).slice(0, 3);
}

// Kalender di HP: kisi bulan kecil, isi hari yang dipilih di bawahnya. Hari terpilih juga ditulis ke alamat
// (?d=) tanpa memanggil server, jadi tombol kembali dari proyek membuka hari yang sama.
export function MonthView({ items, month, today, mine }: { items: CalItem[]; month: string; today: string; mine: boolean }) {
  const [picked, setPicked] = useState(useSearchParams().get("d"));
  const url = (m: string) => `/kalender?m=${m}${mine ? "&saya=1" : ""}`;
  const thisMonth = today.slice(0, 7);
  const dates = monthWeeks(month).flat();
  const day = dates.find((d) => d.inMonth && d.date === picked)?.date ?? (month === thisMonth ? today : items[0]?.date ?? `${month}-01`);
  const byDate = new Map<string, CalItem[]>();
  for (const it of items) byDate.set(it.date, [...(byDate.get(it.date) ?? []), it]);
  const list = byDate.get(day) ?? [];

  const pick = (date: string) => {
    setPicked(date);
    window.history.replaceState(null, "", `${url(month)}&d=${date}`);
  };

  return (
    <div className="panel cm m-only">
      <div className="cm-top">
        <h2>{fmtDate(day)} {day.slice(0, 4)} <span>{dayLabel(day).split(",")[0]}</span></h2>
        {month !== thisMonth && <Link className="now" href={url(thisMonth)} onClick={() => setPicked(null)}>Hari ini</Link>}
        <Link href={url(shiftMonth(month, -1))} aria-label="Bulan sebelumnya"><Icon name="back" /></Link>
        <Link href={url(shiftMonth(month, 1))} aria-label="Bulan berikutnya"><Icon name="chevron" /></Link>
      </div>
      <div className="cm-grid" role="group" aria-label="Pilih tanggal">
        {DAYS.map((d) => <span key={d} aria-hidden="true">{d}</span>)}
        {dates.map(({ date, inMonth }) => {
          if (!inMonth) return <span key={date} />;
          const its = byDate.get(date) ?? [];
          const late = its.filter((i) => i.late).length;
          return (
            <button key={date} type="button" aria-pressed={date === day} aria-current={date === today ? "date" : undefined} onClick={() => pick(date)}
              aria-label={`${dayLabel(date)}${its.length ? `, ${its.length} item` : ""}${late ? `, ${late} telat` : ""}`}>
              <b>{Number(date.slice(8))}</b>
              <span>{dots(its).map((c) => <i key={c} className={c} />)}</span>
            </button>
          );
        })}
      </div>
      <div className="cm-day">
        <h2 aria-live="polite">{day === today ? "Hari ini" : dayLabel(day)}</h2>
        <Link className="cm-add" href={`/tasks?tgl=${day}#todo`} aria-label={`Tambah to-do ${fmtDate(day)}`}><Icon name="plus" /></Link>
      </div>
      {list.length === 0 ? <Empty title="Nggak ada jadwal" /> : (
        <ul className="due">
          {list.map((it, i) => {
            const label = KIND_LABEL[it.kind];
            // Jenis sudah tertulis di atas judul, jadi tidak diulang di keterangan.
            const sub = [it.sub.startsWith(label) ? it.sub.slice(label.length + 3) : it.sub, it.done && "selesai"].filter(Boolean).join(" · ");
            return (
              <li key={i} className={`k-${it.kind}${it.done ? " done" : ""}`}>
                <Icon name={it.done ? "tasks" : ICONS[it.kind]} />
                <Link href={it.href}>
                  <span>{label}</span>
                  <b>{it.title}</b>
                  {(sub || it.late) && <span>{sub}{it.late && <>{sub && " · "}<span className="overdue">telat</span></>}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

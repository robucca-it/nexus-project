"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link, { useLinkStatus } from "next/link";
import { moveContent } from "@/app/projects/[id]/konten/actions";
import { DAYS } from "../calendar";
import { BOARD_COOKIE, type BoardView } from "../config";
import { plural } from "../i18n";
import { Icon, type IconName } from "./Icon";
import { useT } from "./Lang";
import { Submit } from "./Submit";

export type BoardCard = {
  id: number; date: string; idea: string; platform: string; status: string; statusLabel: string;
  /** Gambar pertama konten; `video` bila visual pertamanya video. */
  image: number | null; video: boolean; visuals: number;
  /** Jam tayang (WIB): dari jadwal unggah, atau yang direncanakan. */
  time: string | null; tags: React.ReactNode;
};
export type BoardDay = { date: string; n: number; short: string; long: string };

const keepView = (v: BoardView) => { document.cookie = `${BOARD_COOKIE}=${v}; path=/; max-age=31536000; samesite=lax`; };
const Busy = () => (useLinkStatus().pending ? <i className="kb-wait" aria-hidden="true" /> : null);

/**
 * Jadwal konten satu bulan dengan tiga tampilan dari isi yang sama: papan per hari (strip tanggal di atasnya), kalender bulan, dan daftar.
 * Kartu dan tombol tambah hanyalah tautan; jendelanya dirender halaman (lib/ui/RouteDialog.tsx).
 */
export function ScheduleBoard({ projectId, base, month, title, prev, next, today, days, offset, cards, focus, jump, view: initial, children }: {
  projectId: number; /** Alamat halaman tanpa parameter. */ base: string; month: string; title: string; prev: string; next: string; today: string; days: BoardDay[]; /** Hari pertama bulan ini jatuh di kolom ke berapa (Senin = 0). */ offset: number; cards: BoardCard[];
  /** Hari yang ditampilkan saat bulan dibuka. */ focus: string; /** Hari yang dituju setelah menambah konten. */ jump: string | null; view: BoardView; children?: React.ReactNode;
}) {
  const t = useT();
  const board = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const filter = useRef<HTMLDetailsElement>(null);
  const target = useRef<string | null>(null);
  const placed = useRef<string | null>(null); // bulan yang stripnya sudah diposisikan
  const [view, setView] = useState(initial);
  const [seen, setSeen] = useState<[number, number]>([0, -1]);
  const [platform, setPlatform] = useState("");
  const [status, setStatus] = useState("");
  const [picked, setPicked] = useState<number[] | null>(null); // null = tidak sedang memilih

  // Status berubah (mis. pilihan sudah terkirim) atau pindah bulan: mode memilih selesai.
  const stamp = `${month}|${cards.map((c) => `${c.id}:${c.status}`).join()}`;
  const [last, setLast] = useState(stamp);
  if (last !== stamp) {
    setLast(stamp);
    setPicked(null);
  }

  const shown = cards.filter((c) => (!platform || c.platform === platform) && (!status || c.status === status));
  const options = (key: (c: BoardCard) => [string, string]) => [...new Map(cards.map(key))];
  // Hari yang sudah lewat tidak punya tombol tambah; dari bulan lalu, Tambah konten membuka hari ini.
  const add = (date = month > today ? `${month}-01` : today) => `${base}?m=${date.slice(0, 7)}&baru=${date}`;

  const measure = useCallback(() => {
    const el = board.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const on = [...el.querySelectorAll("[data-date]")].flatMap((c, i) => {
      const r = c.getBoundingClientRect();
      return Math.min(r.right, box.right) - Math.max(r.left, box.left) > r.width / 2 ? [i] : [];
    });
    if (on.length) setSeen((s) => (s[0] === on[0] && s[1] === on.at(-1) ? s : [on[0], on.at(-1)!]));
  }, []);
  const goTo = useCallback((date: string, smooth: boolean) => {
    const el = board.current, col = el?.querySelector(`[data-date="${date}"]`);
    if (!el || !col) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: el.scrollLeft + col.getBoundingClientRect().left - el.getBoundingClientRect().left - parseFloat(getComputedStyle(el).paddingLeft), behavior: smooth && !calm ? "smooth" : "instant" });
  }, []);

  // Posisi awal hanya saat bulan atau tampilan berganti; menutup jendela konten tidak menggeser papan.
  const start = useRef(focus);
  useLayoutEffect(() => { start.current = focus; }, [focus]);
  useLayoutEffect(() => {
    if (view !== "papan") return;
    goTo(target.current ?? start.current, false);
    target.current = null;
    measure();
  }, [view, month, goTo, measure]);
  useEffect(() => { if (jump) goTo(jump, true); }, [jump, goTo]);
  useEffect(() => {
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, [measure]);
  // Di layar sempit strip tanggal ikut bergeser bersama papan.
  useEffect(() => {
    const el = strip.current, day = el?.children[seen[0]] as HTMLElement | undefined;
    if (!el || !day || seen[1] < 0) return;
    el.scrollTo({ left: day.offsetLeft - (el.clientWidth - day.offsetWidth) / 2, behavior: placed.current === month ? "smooth" : "instant" });
    placed.current = month;
  }, [seen, month]);
  useEffect(() => {
    const close = (e: Event) => {
      const d = filter.current;
      if (d?.open && (e instanceof KeyboardEvent ? e.key === "Escape" : !d.contains(e.target as Node))) d.open = false;
    };
    addEventListener("pointerdown", close);
    addEventListener("keydown", close);
    return () => { removeEventListener("pointerdown", close); removeEventListener("keydown", close); };
  }, []);

  const show = (v: BoardView, date?: string) => { target.current = date ?? null; keepView(v); setView(v); };
  const toggle = (id: number) => setPicked((p) => (p?.includes(id) ? p.filter((x) => x !== id) : [...(p ?? []), id]));
  const views: [BoardView, IconName, string][] = [["papan", "board", t("Papan", "Board")], ["bulan", "calendar", t("Kalender", "Calendar")], ["daftar", "list", t("Daftar", "List")]];
  const filtered = !!(platform || status);
  const pick = picked ? shown.filter((c) => picked.includes(c.id)) : [];

  return (
    <div className="panel kb" data-view={view} data-pick={picked ? "" : undefined}>
      <div className="kb-bar">
        <h2>{title}</h2>
        <div className="chipx" role="group" aria-label={t("Pindah bulan", "Change month")}>
          <Link href={prev} aria-label={t("Bulan sebelumnya", "Previous month")} title={t("Bulan sebelumnya", "Previous month")}><Icon name="back" /></Link>
          {today.startsWith(month) && view === "papan"
            ? <button type="button" className="now" onClick={() => goTo(today, true)}>{t("Hari ini", "Today")}</button>
            : <Link href={`${base}?m=${today.slice(0, 7)}`} className="now">{t("Hari ini", "Today")}</Link>}
          <Link href={next} aria-label={t("Bulan berikutnya", "Next month")} title={t("Bulan berikutnya", "Next month")}><Icon name="chevron" /></Link>
        </div>
        <span className="grow" />
        <div className="seg" role="group" aria-label={t("Tampilan", "View")}>
          {views.map(([v, icon, label]) => <button type="button" key={v} aria-pressed={view === v} aria-label={label} title={label} onClick={() => show(v)}><Icon name={icon} /><span>{label}</span></button>)}
        </div>
        {cards.length > 0 && <button type="button" className="ghost kb-b" aria-pressed={!!picked} onClick={() => setPicked(picked ? null : [])}><Icon name="check" />{t("Pilih", "Select")}</button>}
        {cards.length > 0 && (
          <details className="kb-f" ref={filter}>
            <summary aria-label={t("Filter", "Filter")} title={t("Filter", "Filter")}><Icon name="filter" />{filtered && <i aria-label={t("aktif", "active")} />}</summary>
            <div>
              <label htmlFor="kf-p">Platform</label>
              <select id="kf-p" value={platform} onChange={(e) => setPlatform(e.target.value)}><option value="">{t("Semua", "All")}</option>{options((c) => [c.platform, c.platform]).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              <label htmlFor="kf-s">Status</label>
              <select id="kf-s" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("Semua", "All")}</option>{options((c) => [c.status, c.statusLabel]).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              {filtered && <button type="button" className="small ghost" onClick={() => { setPlatform(""); setStatus(""); }}>{t("Hapus filter", "Clear filters")}</button>}
            </div>
          </details>
        )}
        <Link className="btn kb-new" href={add()} scroll={false}><Icon name="plus" />{t("Tambah konten", "Add content")}<Busy /></Link>
      </div>
      {children}

      {view === "papan" && (
        <div className="kb-strip" ref={strip}>
          {days.map((d, i) => {
            const own = shown.filter((c) => c.date === d.date);
            return (
              <button type="button" key={d.date} className={d.date === today ? "today" : undefined} data-on={i >= seen[0] && i <= seen[1] ? "" : undefined} aria-current={d.date === today ? "date" : undefined}
                aria-label={t(`${d.long} ${d.n}, ${own.length} konten`, `${d.long} ${d.n}, ${own.length} ${plural(own.length, "item")}`)} onClick={() => goTo(d.date, true)}>
                <small>{d.short}</small><b>{d.n}</b>
                <span aria-hidden="true">{own.length ? own.slice(0, 3).map((c) => <i key={c.id} className={`st-${c.status}`} />) : <i />}</span>
              </button>
            );
          })}
        </div>
      )}
      {view === "bulan" && <div className="kb-wd" aria-hidden="true">{DAYS.map((d) => <span key={d}>{t(d)}</span>)}</div>}
      {shown.length === 0 && (view === "daftar" || filtered) && <p className="muted kb-none">{filtered ? t("Tidak ada konten yang sesuai filter.", "No content matches the filters.") : t("Belum ada konten bulan ini.", "No content this month.")}</p>}

      <div className="kb-days" ref={board} onScroll={view === "papan" ? measure : undefined} style={{ "--s": offset + 1 } as React.CSSProperties}>
        {days.map((d) => {
          const own = shown.filter((c) => c.date === d.date);
          if (view === "daftar" && own.length === 0) return null;
          const plus = t(`Tambah konten ${d.long} ${d.n}`, `Add content on ${d.long} ${d.n}`);
          return (
            <section key={d.date} data-date={d.date} className={`kb-day${d.date === today ? " today" : ""}`} aria-label={`${d.long} ${d.n}`}>
              <header>
                {view === "bulan" ? <button type="button" className="n" onClick={() => show("papan", d.date)} title={t("Buka di papan", "Open in board")}>{d.n}</button> : <b className="n">{d.n}</b>}
                <span className="kb-dn"><b>{d.long}</b><small>{t(`${own.length} konten`, `${own.length} ${plural(own.length, "item")}`)}</small></span>
                {d.date >= today && <Link className="kb-plus" href={add(d.date)} scroll={false} aria-label={plus} title={plus}><Icon name="plus" /></Link>}
              </header>
              {own.length > 0 ? (
                <ul>
                  {own.map((c) => (
                    <li key={c.id} className={`kc st-${c.status}`}>
                      <Link href={`${base}?m=${month}&open=${c.id}`} scroll={false} tabIndex={picked ? -1 : undefined}>
                        {(c.image || c.video) && (
                          <span className="kc-v">
                            {/* eslint-disable-next-line @next/next/no-img-element -- berkas privat lewat /files (redirect bertanda tangan) */}
                            {c.image ? <img src={`/files/${c.image}`} alt="" loading="lazy" decoding="async" /> : <Icon name="video" />}
                            {c.visuals > 1 && <em>{c.visuals}</em>}
                          </span>
                        )}
                        <span className="kc-m">{c.time && <b>{c.time}</b>}{c.platform}</span>
                        <span className="kc-i">{c.idea}</span>
                        <span className="kc-t">{c.tags}</span>
                        <Busy />
                      </Link>
                      {picked && <label className="kc-p"><input type="checkbox" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} aria-label={t(`Pilih ${c.idea}`, `Select ${c.idea}`)} /></label>}
                    </li>
                  ))}
                </ul>
              ) : view === "papan" && !picked && d.date >= today && (
                <Link className="kb-empty" href={add(d.date)} scroll={false}><Icon name="calendar" />{t("Jadwalkan konten", "Schedule content")}<Busy /></Link>
              )}
            </section>
          );
        })}
      </div>

      {view === "bulan" && cards.length > 0 && <div className="kb-lg">{options((c) => [c.status, c.statusLabel]).map(([k, v]) => <span key={k} className={`tag st-${k}`}>{v}</span>)}</div>}

      {picked && (
        <form className="kb-pick" action={moveContent}>
          <input type="hidden" name="project_id" value={projectId} /><input type="hidden" name="month" value={month} />
          {pick.map((c) => <input type="hidden" name="ids" value={c.id} key={c.id} />)}
          <b>{t(`${pick.length} dipilih`, `${pick.length} selected`)}</b>
          <button type="button" className="small ghost" onClick={() => setPicked(pick.length === shown.length ? [] : shown.map((c) => c.id))}>{pick.length === shown.length ? t("Kosongkan", "Clear") : t("Pilih semua", "Select all")}</button>
          <span className="grow" />
          <button type="button" className="small ghost" onClick={() => setPicked(null)}>{t("Batal", "Cancel")}</button>
          <Submit className="small ghost" name="to" value="disetujui" disabled={pick.length === 0}>{t("Tandai disetujui", "Mark as approved")}</Submit>
          <Submit className="small" name="to" value="review_klien" disabled={pick.length === 0}>{t("Kirim ke klien", "Send to client")}</Submit>
        </form>
      )}
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import type { Quote, Reaction, Reader } from "../teamChat";
import { Avatar, colorOf } from "./Avatar";
import { Icon } from "./Icon";
import { useT } from "./Lang";

type T = ReturnType<typeof useT>;
const nameOf = (t: T, q: Quote) => (q.mine ? t("Anda", "You") : q.author ?? t("Akun dihapus", "Deleted account"));
const textOf = (t: T, q: Quote) => (q.recalled ? t("Pesan ini ditarik", "This message was unsent") : q.body || t("Gambar", "Image"));

/** Kutipan pesan yang dibalas: di dalam bubble (`onOpen` = lompat ke pesannya) dan di atas kotak tulis. */
export function QuoteCard({ q, onOpen }: { q: Quote; onOpen?: () => void }) {
  const t = useT();
  const inner = (
    <>
      <span className="qt-t"><b>{nameOf(t, q)}</b><span className={q.recalled ? "gone" : undefined}>{!q.recalled && !q.body && <Icon name="photo" />}{textOf(t, q)}</span></span>
      {/* eslint-disable-next-line @next/next/no-img-element -- gambar chat privat lewat route sendiri */}
      {q.image && <img src={`/chat/gambar/${q.image.id}${q.image.thumb ? "?kecil=1" : ""}`} alt="" loading="lazy" />}
    </>
  );
  const style = { "--c": colorOf(q.author ?? "?") } as React.CSSProperties;
  return onOpen ? <button type="button" className="qt" style={style} onClick={onOpen}>{inner}</button> : <div className="qt" style={style}>{inner}</div>;
}

/** Centang dua: abu = terkirim, biru = sudah dibaca semua anggota ruang. */
export function Ticks({ read }: { read: boolean }) {
  const t = useT();
  return (
    <svg className={read ? "tks read" : "tks"} viewBox="0 0 18 11" role="img" aria-label={read ? t("Dibaca semua", "Read by everyone") : t("Terkirim", "Sent")}>
      <path d="m1 6.2 3.4 3.5L11.6 1M8 8.7l1 1L16.6 1" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Reaksi di tepi bawah bubble; ditekan = siapa saja yang memberi. */
export function Reactions({ list, onOpen }: { list: Reaction[]; onOpen: () => void }) {
  const t = useT();
  const kinds = [...new Set(list.map((r) => r.emoji))];
  return (
    <button type="button" className="rx" onClick={onOpen} title={list.map((r) => r.name).join(", ")} aria-label={t(`${list.length} reaksi: ${kinds.join(" ")}`, `${list.length} reactions: ${kinds.join(" ")}`)}>
      {kinds.join("")}{list.length > 1 && <span className="num">{list.length}</span>}
    </button>
  );
}

/** Pesan tersemat di atas ruang. Ditekan = lompat ke pesannya, lalu bergeser ke sematan berikutnya. */
export function PinBar({ pins, onOpen }: { pins: Quote[]; onOpen: (id: number) => void }) {
  const t = useT();
  const [at, setAt] = useState(0);
  const i = at % pins.length, q = pins[i];
  return (
    <button type="button" className="pinb" onClick={() => { onOpen(q.id); setAt(i + 1); }} aria-label={t(`Pesan tersemat dari ${nameOf(t, q)}: ${textOf(t, q)}`, `Pinned message from ${nameOf(t, q)}: ${textOf(t, q)}`)}>
      <Icon name="pin" />
      <span className="pinb-t"><b>{nameOf(t, q)}</b> {textOf(t, q)}</span>
      {pins.length > 1 && <span className="num muted">{i + 1}/{pins.length}</span>}
    </button>
  );
}

/** Dialog kecil dengan judul dan tombol tutup; dipakai Info pesan dan daftar reaksi. */
export function MsgDialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="mdlg" aria-label={title} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) ref.current?.close(); }}>
      <div className="mdlg-in">
        <header><h2>{title}</h2><button type="button" className="ib" aria-label={t("Tutup", "Close")} onClick={() => ref.current?.close()}><Icon name="close" /></button></header>
        {children}
      </div>
    </dialog>
  );
}

/** Info pesan: siapa yang sudah membaca dan jamnya, lalu siapa yang belum. Ikut diperbarui selama terbuka. */
export function ReadersDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const t = useT();
  const [data, setData] = useState<{ read: Reader[]; unread: Reader[] } | null>(null);
  const [error, setError] = useState(false);
  const [now] = useState(() => Date.now());
  useEffect(() => {
    const abort = new AbortController();
    const load = async () => {
      try {
        const r = await fetch(`/chat/pesan/info?id=${id}`, { cache: "no-store", signal: abort.signal });
        if (r.ok) setData(await r.json());
        setError(!r.ok);
      } catch {
        if (!abort.signal.aborted) setError(true);
      }
    };
    void load();
    const timer = setInterval(load, 4000);
    return () => { abort.abort(); clearInterval(timer); };
  }, [id]);

  const today = new Date(now + 7 * 3600_000).toISOString().slice(0, 10); // WIB, sama dengan jam di bubble
  const list = (rows: Reader[]) => (
    <ul>
      {rows.map((r, i) => <li key={i}><Avatar name={r.name} photo={r.photo} /><span>{r.name}</span>{r.day && r.time && <time className="muted num">{r.day === today ? t("Hari ini", "Today") : t.day(r.day, false)}, {r.time.replace(":", ".")}</time>}</li>)}
    </ul>
  );
  return (
    <MsgDialog title={t("Info pesan", "Message info")} onClose={onClose}>
      {error && !data && <p className="muted">{t("Info pesan tidak dapat dimuat. Mencoba lagi…", "Message info could not be loaded. Retrying…")}</p>}
      {data && (
        <>
          <h3><Ticks read />{t("Sudah dibaca", "Read by")} <span className="muted num">{data.read.length}</span></h3>
          {data.read.length > 0 ? list(data.read) : <p className="muted">{t("Belum ada yang membaca.", "No one has read it yet.")}</p>}
          {data.unread.length > 0 && <><h3><Ticks read={false} />{t("Belum dibaca", "Not read by")} <span className="muted num">{data.unread.length}</span></h3>{list(data.unread)}</>}
        </>
      )}
    </MsgDialog>
  );
}

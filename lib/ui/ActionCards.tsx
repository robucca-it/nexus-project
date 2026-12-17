"use client";

import Link from "next/link";
import { Icon } from "./Icon";
import { Submit } from "./Submit";

export type Card = { id: number; summary: string; status: "menunggu" | "jalan" | "selesai" | "gagal" | "batal"; result: string | null; href: string | null; runBy: string | null };

const LABEL: Record<Card["status"], string> = { menunggu: "Nunggu konfirmasi", jalan: "Lagi dibuat", selesai: "Jadi", gagal: "Gagal", batal: "Dibatalin" };

// Kartu draf dari Asisten. Draf baru dibuat setelah orang menekan Jalankan (server action).
export function ActionCards({ cards, run, cancel }: { cards: Card[]; run: (fd: FormData) => Promise<void>; cancel: (fd: FormData) => Promise<void> }) {
  return (
    <div className="act-cards">
      {cards.map((c) => (
        <div key={c.id} id={`a${c.id}`} className={`act-card ${c.status}`}>
          <div className="act-h">
            <Icon name="sparkle" />
            <b>{c.summary}</b>
            <span className={`act-st ${c.status}`}>{LABEL[c.status]}</span>
          </div>
          {c.result && <p className={c.status === "gagal" ? "act-err" : "muted"}>{c.result}{c.runBy && c.status === "selesai" ? ` · ${c.runBy}` : ""}</p>}
          {(c.status === "menunggu" || c.status === "gagal") && (
            <form className="act-btns">
              <input type="hidden" name="action_id" value={c.id} />
              <Submit className="ai small" formAction={run} pendingText="AI lagi bikin…">{c.status === "gagal" ? "Coba lagi" : "Jalankan"}</Submit>
              <Submit className="ghost small" formAction={cancel}>Batal</Submit>
            </form>
          )}
          {c.status === "jalan" && <p className="muted">Lagi dibuat. Refresh sebentar lagi.</p>}
          {c.status === "selesai" && c.href && <Link className="btn ghost small" href={c.href}>Buka<Icon name="arrowRight" /></Link>}
        </div>
      ))}
    </div>
  );
}

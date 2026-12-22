"use client";

import Link from "next/link";
import { Icon } from "./Icon";
import { Submit } from "./Submit";
import { useT } from "./Lang";
import { m } from "../i18n";

export type Card = { id: number; summary: string; status: "menunggu" | "jalan" | "selesai" | "gagal" | "batal"; result: string | null; href: string | null; runBy: string | null };

const LABEL: Record<Card["status"], string> = { menunggu: m("Menunggu konfirmasi", "Awaiting confirmation"), jalan: m("Sedang dibuat", "In progress"), selesai: m("Selesai", "Completed"), gagal: m("Gagal", "Failed"), batal: m("Dibatalkan", "Cancelled") };

// Kartu draf dari Asisten. Draf baru dibuat setelah orang menekan Jalankan (server action).
export function ActionCards({ cards, run, cancel }: { cards: Card[]; run: (fd: FormData) => Promise<void>; cancel: (fd: FormData) => Promise<void> }) {
  const t = useT();
  return (
    <div className="act-cards">
      {cards.map((c) => (
        <div key={c.id} id={`a${c.id}`} className={`act-card ${c.status}`}>
          <div className="act-h">
            <Icon name="sparkle" />
            <b>{t(c.summary)}</b>
            <span className={`act-st ${c.status}`}>{t(LABEL[c.status])}</span>
          </div>
          {c.result && <p className={c.status === "gagal" ? "act-err" : "muted"}>{t(c.result)}{c.runBy && c.status === "selesai" ? ` · ${c.runBy}` : ""}</p>}
          {(c.status === "menunggu" || c.status === "gagal") && (
            <form className="act-btns">
              <input type="hidden" name="action_id" value={c.id} />
              <Submit className="ai small" formAction={run} pendingText={t("AI sedang membuat…", "AI is generating…")}>{c.status === "gagal" ? t("Coba lagi", "Try again") : t("Jalankan", "Run")}</Submit>
              <Submit className="ghost small" formAction={cancel}>{t("Batal", "Cancel")}</Submit>
            </form>
          )}
          {c.status === "jalan" && <p className="muted">{t("Sedang dibuat. Muat ulang halaman beberapa saat lagi.", "In progress. Reload the page shortly.")}</p>}
          {c.status === "selesai" && c.href && <Link className="btn ghost small" href={c.href}>{t("Buka", "Open")}<Icon name="arrowRight" /></Link>}
        </div>
      ))}
    </div>
  );
}

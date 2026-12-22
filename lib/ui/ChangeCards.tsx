"use client";

import Link from "next/link";
import { Icon } from "./Icon";
import { Submit } from "./Submit";
import { useT } from "./Lang";
import { m } from "../i18n";

export type ChangeCard = {
  id: number; summary: string; detail: string; reason: string | null;
  status: "menunggu" | "disetujui" | "ditolak" | "gagal" | "batal";
  result: string | null; href: string | null; creator: string | null; decider: string | null;
  /** Ditentukan server: boleh setujui/tolak, boleh batal (pengusul). */
  canDecide: boolean; canCancel: boolean;
  /** Teks status "menunggu" (menunggu admin atau menunggu pengguna itu sendiri). */
  waiting: string;
};

const LABEL: Record<Exclude<ChangeCard["status"], "menunggu">, string> = { disetujui: m("Disetujui", "Approved"), ditolak: m("Ditolak", "Rejected"), gagal: m("Gagal", "Failed"), batal: m("Dibatalkan", "Cancelled") };

// Kartu usulan perubahan dari Sora. Data baru berubah setelah yang berhak menekan Setujui (server action).
export function ChangeCards({ cards, approve, reject, cancel, back }: {
  cards: ChangeCard[]; approve: (fd: FormData) => Promise<void>; reject: (fd: FormData) => Promise<void>; cancel: (fd: FormData) => Promise<void>; back: string;
}) {
  const t = useT();
  return (
    <div className="act-cards">
      {cards.map((c) => (
        <div key={c.id} id={`u${c.id}`} className={`act-card chg ${c.status}`}>
          <div className="act-h">
            <Icon name="check" />
            <b>{t(c.summary)}</b>
            <span className={`act-st ${c.status === "disetujui" ? "selesai" : c.status}`}>{c.status === "menunggu" ? t(c.waiting) : t(LABEL[c.status])}</span>
          </div>
          {c.detail && <p className="chg-d">{t(c.detail)}</p>}
          {c.reason && <p className="muted">{t("Alasan: ", "Reason: ")}{c.reason}</p>}
          {c.creator && <p className="muted">{t("Diajukan oleh ", "Requested by ")}{c.creator}{c.decider && c.status !== "menunggu" ? t(` · diputuskan ${c.decider}`, ` · decided by ${c.decider}`) : ""}</p>}
          {c.result && <p className={c.status === "gagal" ? "act-err" : "muted"}>{t(c.result)}</p>}
          {c.status === "menunggu" && (c.canDecide || c.canCancel) && (
            <form className="act-btns">
              <input type="hidden" name="change_id" value={c.id} />
              <input type="hidden" name="back" value={back} />
              {c.canDecide && <Submit className="small" formAction={approve} pendingText={t("Menyimpan…", "Saving…")}>{t("Setujui", "Approve")}</Submit>}
              {c.canDecide && <Submit className="ghost small" formAction={reject}>{t("Tolak", "Reject")}</Submit>}
              {c.canCancel && !c.canDecide && <Submit className="ghost small" formAction={cancel}>{t("Batal", "Cancel")}</Submit>}
            </form>
          )}
          {c.status === "disetujui" && c.href && <Link className="btn ghost small" href={c.href}>{t("Buka", "Open")}<Icon name="arrowRight" /></Link>}
        </div>
      ))}
    </div>
  );
}

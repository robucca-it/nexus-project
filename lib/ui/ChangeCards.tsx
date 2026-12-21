"use client";

import Link from "next/link";
import { Icon } from "./Icon";
import { Submit } from "./Submit";

export type ChangeCard = {
  id: number; summary: string; detail: string; reason: string | null;
  status: "menunggu" | "disetujui" | "ditolak" | "gagal" | "batal";
  result: string | null; href: string | null; creator: string | null; decider: string | null;
  /** Ditentukan server: boleh setujui/tolak, boleh batal (pengusul). */
  canDecide: boolean; canCancel: boolean;
  /** Teks status "menunggu" (mis. "Nunggu admin" atau "Nunggu kamu"). */
  waiting: string;
};

const LABEL: Record<Exclude<ChangeCard["status"], "menunggu">, string> = { disetujui: "Disetujui", ditolak: "Ditolak", gagal: "Gagal", batal: "Dibatalin" };

// Kartu usulan perubahan dari Sora. Data baru berubah setelah yang berhak menekan Setujui (server action).
export function ChangeCards({ cards, approve, reject, cancel, back }: {
  cards: ChangeCard[]; approve: (fd: FormData) => Promise<void>; reject: (fd: FormData) => Promise<void>; cancel: (fd: FormData) => Promise<void>; back: string;
}) {
  return (
    <div className="act-cards">
      {cards.map((c) => (
        <div key={c.id} id={`u${c.id}`} className={`act-card chg ${c.status}`}>
          <div className="act-h">
            <Icon name="check" />
            <b>{c.summary}</b>
            <span className={`act-st ${c.status === "disetujui" ? "selesai" : c.status}`}>{c.status === "menunggu" ? c.waiting : LABEL[c.status]}</span>
          </div>
          {c.detail && <p className="chg-d">{c.detail}</p>}
          {c.reason && <p className="muted">Alasan: {c.reason}</p>}
          {c.creator && <p className="muted">Diminta {c.creator}{c.decider && c.status !== "menunggu" ? ` · diputuskan ${c.decider}` : ""}</p>}
          {c.result && <p className={c.status === "gagal" ? "act-err" : "muted"}>{c.result}</p>}
          {c.status === "menunggu" && (c.canDecide || c.canCancel) && (
            <form className="act-btns">
              <input type="hidden" name="change_id" value={c.id} />
              <input type="hidden" name="back" value={back} />
              {c.canDecide && <Submit className="small" formAction={approve} pendingText="Lagi disimpan…">Setujui</Submit>}
              {c.canDecide && <Submit className="ghost small" formAction={reject}>Tolak</Submit>}
              {c.canCancel && !c.canDecide && <Submit className="ghost small" formAction={cancel}>Batal</Submit>}
            </form>
          )}
          {c.status === "disetujui" && c.href && <Link className="btn ghost small" href={c.href}>Buka<Icon name="arrowRight" /></Link>}
        </div>
      ))}
    </div>
  );
}

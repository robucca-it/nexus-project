import { mayDecide, type ChangeRow, type ChangeUser } from "../assistantChanges";
import type { ChangeCard } from "./ChangeCards";
import { m } from "../i18n.ts";

/** Baris usulan -> data kartu untuk penonton ini (hak setujui/batal dihitung di server). */
export function changeCard(u: ChangeUser, c: ChangeRow): ChangeCard {
  const canDecide = mayDecide(u, c);
  return {
    id: c.id, summary: c.summary, detail: c.detail, reason: c.reason, status: c.status, result: c.result, href: c.href,
    creator: c.creator, decider: c.decider, canDecide, canCancel: c.created_by === u.id,
    waiting: c.owner_only ? m("Menunggu persetujuan Anda", "Awaiting your approval") : canDecide ? m("Perlu persetujuan Anda", "Needs your approval") : m("Menunggu persetujuan admin", "Awaiting admin approval"),
  };
}

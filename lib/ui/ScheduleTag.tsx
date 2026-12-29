import type { ScheduleStatus } from "../socialSchedule";
import { m, type T } from "../i18n";

const TAGS: Record<ScheduleStatus, [tone: string, label: string]> = {
  terjadwal: ["blue", m("Terjadwal", "Scheduled")], mengirim: ["orange", m("Sedang dikirim", "Sending")], dikirim: ["orange", m("Menunggu tayang", "Awaiting publish")],
  terbit: ["green", m("Dipublikasikan", "Published")], gagal: ["red", m("Gagal", "Failed")], batal: ["gray", m("Dibatalkan", "Cancelled")],
};

export function ScheduleTag({ t, status, children }: { t: T; status: ScheduleStatus; children?: React.ReactNode }) {
  const [tone, label] = TAGS[status];
  return <span className={`tag dot t-${tone}`}>{t(label)}{children}</span>;
}

const HM = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
/** "HH:MM" menurut bahasa: "10.00" atau "10:00". */
export const clock = (hm: string, t: T) => new Date(`1970-01-01T${hm}:00Z`).toLocaleTimeString(t.locale, { ...HM, timeZone: "UTC" });

const WIB = { timeZone: "Asia/Jakarta" } as const;
/** "30 Des 10.00" dalam WIB. */
export const wibTime = (iso: string, t: T) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString(t.locale, { ...WIB, day: "numeric", month: "short" })} ${d.toLocaleTimeString(t.locale, { ...WIB, ...HM })}`;
};

import Link from "next/link";
import { cancelSchedule, scheduleContent } from "@/app/projects/[id]/konten/actions";
import { plural, m, type T } from "../i18n";
import { platformName, type SocialAccount } from "../social";
import { ACTIVE, networkOf, type PostPlan, type ScheduleView } from "../socialSchedule";
import { ScheduleTag, wibTime } from "./ScheduleTag";
import { Submit } from "./Submit";
import { TimeInput } from "./TimeInput";

const TYPES = { image: m("Gambar", "Image"), video: "Video", reel: "Reels", album: "Carousel", story: "Story" };
const handle = (a: SocialAccount) => (a.username ? `@${a.username}` : a.name);

/** "Carousel · 3 gambar · 512 karakter": yang akan tayang, dari isi yang tersimpan. */
function Summary({ t, plan }: { t: T; plan: Extract<PostPlan, { ok: true }> }) {
  const n = [...plan.text].length;
  return <p className="muted">{[
    t(TYPES[plan.type]),
    plan.images > 1 || (plan.images > 0 && plan.videos > 0) ? t(`${plan.images} gambar`, `${plan.images} ${plural(plan.images, "image")}`) : null,
    plan.videos > 0 && plan.images > 0 ? `${plan.videos} video` : null,
    plan.type === "story" ? t("tanpa caption", "no caption") : t(`${n} karakter`, `${n} ${plural(n, "character")}`),
  ].filter(Boolean).join(" · ")}</p>;
}

/** Unggah terjadwal satu konten. Staf melihat statusnya; hanya admin yang bisa menjadwalkan dan membatalkan. */
export function ScheduleBox({ t, c, projectId, schedule: s, plan, accounts, all, admin, superAdmin, expiresAt }: {
  t: T; c: { id: number; publish_date: string; publish_time: string | null; platform: string; status: string }; projectId: number; schedule: ScheduleView | undefined; plan: PostPlan;
  accounts: SocialAccount[]; all: SocialAccount[]; admin: boolean; superAdmin: boolean; expiresAt: string | null;
}) {
  const active = s && (ACTIVE as readonly string[]).includes(s.status);
  const form = admin && !active && c.status === "disetujui";
  if (!s && !form) return null;
  const account = s && all.find((a) => a.id === s.account_id);
  const net = platformName(networkOf(c.platform) ?? c.platform);
  return (
    <div className="body sch" id={`sch${c.id}`}>
      <h3>{t("Unggah terjadwal", "Scheduled post")}</h3>
      {s && (
        <div className="sch-s">
          <ScheduleTag t={t} status={s.status} />
          <span>{wibTime(s.publish_at, t)} WIB{account ? ` · ${handle(account)}` : ""}</span>
          {s.post_url && <a href={s.post_url} target="_blank" rel="noreferrer">{t("Lihat unggahan", "View post")}</a>}
          {active && admin && (
            <form action={cancelSchedule}>
              <input type="hidden" name="project_id" value={projectId} /><input type="hidden" name="content_id" value={c.id} />
              <Submit className="small ghost" pendingText={t("Membatalkan…", "Cancelling…")}>{t("Batalkan jadwal", "Cancel schedule")}</Submit>
            </form>
          )}
          {s.error && <p className={s.status === "gagal" ? "overdue" : "muted"}>{t(s.error)}</p>}
        </div>
      )}
      {active && expiresAt && expiresAt < s.publish_at && <p className="overdue">{t(`Paket Repliz berakhir ${wibTime(expiresAt, t)} WIB, sebelum jam tayang.`, `The Repliz plan expires ${wibTime(expiresAt, t)} WIB, before the publish time.`)}</p>}
      {form && (!plan.ok ? <p className="overdue">{t(plan.error)}</p> : accounts.length === 0 ? (
        <p className="muted">{t(`Belum ada akun ${net} yang dipasangkan dengan klien ini.`, `No ${net} account is paired with this client.`)}{superAdmin && <> <Link href="/media-sosial">{t("Pasangkan akun", "Pair an account")}</Link></>}</p>
      ) : (
        <form action={scheduleContent} key={`${s?.id ?? 0}:${c.publish_date}:${c.publish_time ?? ""}`}>
          <input type="hidden" name="project_id" value={projectId} /><input type="hidden" name="content_id" value={c.id} />
          <Summary t={t} plan={plan} />
          <div className="sch-f">
            <div><label htmlFor={`sa${c.id}`}>{t("Akun", "Account")}</label>
              <select id={`sa${c.id}`} name="account_id" defaultValue={s?.account_id ?? accounts[0].id}>{accounts.map((a) => <option key={a.id} value={a.id} disabled={!a.connected}>{handle(a)}{a.connected ? "" : t(" (terputus)", " (disconnected)")}</option>)}</select></div>
            <div><label htmlFor={`sd${c.id}`}>{t("Tanggal", "Date")}</label><input id={`sd${c.id}`} type="date" name="date" required defaultValue={c.publish_date} /></div>
            <div><label htmlFor={`st${c.id}`}>{t("Jam (WIB)", "Time (WIB)")}</label><TimeInput id={`st${c.id}`} name="time" required defaultValue={c.publish_time ?? ""} /></div>
            <Submit pendingText={t("Menyiapkan…", "Preparing…")}>{t("Jadwalkan", "Schedule")}</Submit>
          </div>
        </form>
      ))}
    </div>
  );
}

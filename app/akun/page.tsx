import { isSuperAdmin, requireUser } from "@/lib/auth";
import { USER_AGENCIES, USER_ROLES } from "@/lib/users";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import Link from "next/link";
import { PageHeader } from "@/lib/ui/Page";
import { PushPanel } from "@/lib/ui/Push";
import { Submit } from "@/lib/ui/Submit";
import { AvatarUpload } from "@/lib/ui/AvatarUpload";
import { avatarUrl } from "@/lib/avatars";
import { BACKUP_KEEP_DAYS, backupStatus } from "@/lib/backup";
import { db } from "@/lib/db";
import { objectStore } from "@/lib/storage";
import { addDays, todayWIB } from "@/lib/util";
import { changeOwnPassword, deleteAvatar, logoutWaNumber, makeWaCode, startWaBridge, removeReplizKey, saveReplizKey, stopWaBridge, unlinkWa, uploadAvatar } from "./actions";
import { socialStatus } from "@/lib/social";
import { getLink, linkedNumber, soraNumber, waEnabled } from "@/lib/whatsapp";
import { waStatus } from "@/lib/waProcess";
import { AutoRefresh } from "@/lib/ui/AutoRefresh";
import QRCode from "qrcode";
import { logout } from "../actions";
import { getT, pageTitle } from "@/lib/i18nServer";
import { m } from "@/lib/i18n";

export const generateMetadata = pageTitle(m("Akun", "Account"));

const wib = (iso: string, loc: string) => new Date(iso).toLocaleString(loc, { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Status backup database ke luar server. Hanya untuk super admin: backup yang diam-diam gagal harus terlihat. */
async function BackupPanel() {
  const t = await getT();
  const on = objectStore() !== null;
  const s = backupStatus(db());
  // Lebih dari sehari tanpa backup baru = ada yang salah walau tidak ada pesan gagal (mis. proses tidak pernah memeriksa).
  const stale = on && s.lastDate !== null && s.lastDate < addDays(todayWIB(), -1);
  return (
    <section className="panel" aria-label={t("Pencadangan basis data", "Database backup")}>
      <h2>{t("Pencadangan basis data", "Database backup")}</h2>
      {!on ? (
        <p className="muted">{t("Pencadangan ke luar server belum aktif. Pencadangan harian di server tetap berjalan.", "Off-site backup is not active. Daily on-server backups are still running.")}</p>
      ) : s.lastAt ? (
        <p className={stale ? "overdue" : "muted"}>
          {t("Pencadangan terakhir: ", "Last successful backup: ")}{wib(s.lastAt, t.locale)} WIB{s.lastBytes ? ` (${t.bytes(s.lastBytes)})` : ""}{t(". Disimpan selama ", ". Retained for ")}{BACKUP_KEEP_DAYS}{t(" hari.", " days.")}
          {stale && t(" Tidak ada pencadangan baru selama lebih dari satu hari.", " No new backup for more than a day.")}
        </p>
      ) : (
        <p className="muted">{t("Belum ada pencadangan ke luar server.", "No off-site backups yet.")}</p>
      )}
      {on && s.error && <div className="alert err">{t("Pencadangan terakhir gagal", "The last backup failed")}{s.errorAt ? ` (${wib(s.errorAt, t.locale)} WIB)` : ""}: {t(s.error)}{t(" Sistem mencoba ulang setiap jam.", " Retrying every hour.")}</div>}
    </section>
  );
}

/** Sora lewat WhatsApp: tautkan nomor dengan mengirim kode dari WA sendiri (lib/whatsapp.ts). */
async function WaPanel({ userId }: { userId: number }) {
  const t = await getT();
  const sora = soraNumber(db());
  if (!sora || !waEnabled(db())) return null;
  const l = getLink(db(), userId);
  const code = l?.code && l.code_expires && new Date(`${l.code_expires.replace(" ", "T")}Z`) > new Date() ? `SORA-${l.code}` : null;
  const chat = `https://wa.me/${sora}`;
  return (
    <section className="panel wa" id="wa" aria-label={t("WhatsApp Sora", "Sora on WhatsApp")}>
      <h2>{t("Sora di WhatsApp", "Sora on WhatsApp")}</h2>
      {l?.jid && <p>{t("Terhubung", "Connected")}{linkedNumber(l) ? t(` ke ${linkedNumber(l)}`, ` to ${linkedNumber(l)}`) : ""}{t(". Hubungi Sora di ", ". Chat with Sora at ")}<a href={chat} target="_blank" rel="noreferrer">+{sora}</a>.</p>}
      {code ? (
        <>
          <p>{t("Kirim kode ini ke Sora dari WhatsApp Anda. Berlaku 15 menit.", "Send this code to Sora from your WhatsApp. It is valid for 15 minutes.")}</p>
          <p className="wa-code">{code}</p>
          <div className="actions">
            <a className="btn" href={`${chat}?text=${encodeURIComponent(code)}`} target="_blank" rel="noreferrer">{t("Kirim melalui WhatsApp", "Send via WhatsApp")}</a>
            <form action={makeWaCode}><Submit className="ghost" pendingText={t("Membuat…", "Creating…")}>{t("Kode baru", "New code")}</Submit></form>
          </div>
        </>
      ) : (
        <div className="actions">
          <form action={makeWaCode}><Submit className={l?.jid ? "ghost small" : undefined} pendingText={t("Membuat…", "Creating…")}>{l?.jid ? t("Ganti nomor", "Change number") : t("Hubungkan WhatsApp", "Connect WhatsApp")}</Submit></form>
          {l?.jid && <form action={unlinkWa}><Submit className="ghost small" pendingText={t("Memutus…", "Disconnecting…")}>{t("Putuskan", "Disconnect")}</Submit></form>}
        </div>
      )}
    </section>
  );
}

/** Super admin: nyalakan jembatan WhatsApp dan tautkan nomor Sora dengan scan QR (lib/waProcess.ts). */
async function WaSetupPanel() {
  const t = await getT();
  const on = waEnabled(db());
  const s = waStatus();
  const qr = on && s.state === "qr" && s.qr ? await QRCode.toDataURL(s.qr, { margin: 2, width: 560 }) : null;
  return (
    <section className="panel wa-setup" aria-label={t("Pengaturan WhatsApp Sora", "Sora WhatsApp settings")}>
      <h2>{t("Nomor WhatsApp Sora", "Sora's WhatsApp number")}</h2>
      {on && s.state !== "tersambung" && <AutoRefresh ms={3000} />}
      {!on ? (
        <>
          {s.error && <div className="alert err">{t(s.error ?? "")}</div>}
          <div className="actions"><form action={startWaBridge}><Submit pendingText={t("Mengaktifkan…", "Enabling…")}>{t("Tampilkan kode QR", "Show QR code")}</Submit></form></div>
        </>
      ) : (
        <>
          {qr ? (
            <>
              <p>{t("Di ponsel dengan nomor khusus Sora, buka WhatsApp > Perangkat tertaut > Tautkan perangkat, lalu pindai kode ini.", "On the phone with Sora's dedicated number, open WhatsApp > Linked devices > Link a device, then scan this code.")}</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="wa-qr" src={qr} width={280} height={280} alt={t("Kode QR untuk menautkan WhatsApp Sora", "QR code to link Sora's WhatsApp")} />
            </>
          ) : s.state === "tersambung" ? (
            <p>{t("Terhubung", "Connected")}{s.me ? t(` di ${s.me}`, ` on ${s.me}`) : ""}.</p>
          ) : s.state === "galat" ? (
            <div className="alert err">{t(s.error ?? "")}</div>
          ) : (
            <p className="muted">{t("Menghubungkan ke WhatsApp…", "Connecting to WhatsApp…")}</p>
          )}
          <div className="actions">
            {s.state === "tersambung" && (
              <form action={logoutWaNumber}><Submit className="ghost small" pendingText={t("Melepas…", "Unlinking…")} confirmText={t("Lepas nomor ini dari Sora?", "Unlink this number from Sora?")}>{t("Ganti nomor", "Change number")}</Submit></form>
            )}
            <form action={stopWaBridge}><Submit className="ghost small" pendingText={t("Menonaktifkan…", "Disabling…")}>{t("Nonaktifkan", "Disable")}</Submit></form>
          </div>
        </>
      )}
    </section>
  );
}

/** Super admin: kunci API Repliz untuk menu Media sosial. Kunci yang tersimpan tidak pernah ditampilkan lagi. */
async function ReplizPanel() {
  const t = await getT();
  const s = socialStatus(db());
  // Paket Repliz tidak diperpanjang otomatis, jadi masa berlakunya harus terlihat sebelum habis.
  const expiring = s.expiresAt !== null && s.expiresAt.slice(0, 10) <= addDays(todayWIB(), 5);
  return (
    <section className="panel" id="repliz" aria-label="Repliz">
      <h2>{t("Media sosial (Repliz)", "Social media (Repliz)")}</h2>
      {s.error && <div className="alert err">{t(s.error)}</div>}
      {s.connected ? (
        <>
          <p className={expiring ? "overdue" : "muted"}>
            {t("Terhubung", "Connected")}{s.plan ? t(`, paket ${s.plan[0].toUpperCase()}${s.plan.slice(1)}`, `, ${s.plan[0].toUpperCase()}${s.plan.slice(1)} plan`) : ""}{s.expiresAt ? t(`, berlaku sampai ${t.date(s.expiresAt, true)}`, `, valid until ${t.date(s.expiresAt, true)}`) : ""}.
          </p>
          <div className="actions">
            <Link className="btn ghost small" href="/media-sosial">{t("Buka Media sosial", "Open Social media")}</Link>
            <form action={removeReplizKey}><Submit className="ghost small" pendingText={t("Memutus…", "Disconnecting…")} confirmText={t("Putuskan Repliz? Insight yang tersimpan tetap ada.", "Disconnect Repliz? Saved insights are kept.")}>{t("Putuskan", "Disconnect")}</Submit></form>
          </div>
        </>
      ) : (
        <form action={saveReplizKey} autoComplete="off">
          <p className="muted">{t("Kunci tersedia di Repliz, menu Settings > Public API.", "Find the keys in Repliz under Settings > Public API.")}</p>
          <div className="grid2">
            <div><label htmlFor="rk">Access Key</label><input id="rk" name="access" required maxLength={300} autoComplete="off" spellCheck={false} autoCapitalize="none" /></div>
            <div><label htmlFor="rs">Secret Key</label><input id="rs" name="secret" type="password" required maxLength={300} autoComplete="new-password" /></div>
          </div>
          <div className="actions"><Submit pendingText={t("Menghubungkan…", "Connecting…")}>{t("Hubungkan", "Connect")}</Submit></div>
        </form>
      )}
    </section>
  );
}

export default async function AkunPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const u = await requireUser();
  return (
    <>
      <PageHeader title={t("Akun", "Account")} icon="account" color="#8e8e93" />
      <Flash searchParams={searchParams} />
      <div className="grid2 akun">
        <section className="panel me" data-drop={t("Foto profil", "Profile photo")} aria-label={t("Profil", "Profile")}>
          <AvatarUpload key={u.avatar ?? ""} name={u.name} photo={avatarUrl(u.id, u.avatar)} upload={uploadAvatar} remove={deleteAvatar}>
            <h2>{u.name}</h2>
            <p className="muted">{u.email}</p>
          </AvatarUpload>
          <dl className="facts">
            <div><dt>{t("Divisi", "Division")}</dt><dd>{t(USER_AGENCIES[u.agency])}</dd></div>
            <div><dt>{t("Peran", "Role")}</dt><dd>{t(USER_ROLES[u.role])}</dd></div>
          </dl>
          <div className="me-foot">
            {isSuperAdmin(u) && <Link className="btn ghost small" href="/karyawan">{t("Kelola karyawan", "Manage employees")}</Link>}
            {isSuperAdmin(u) && <Link className="btn ghost small" href="/pemakaian-ai">{t("Penggunaan AI", "AI usage")}</Link>}
            <form action={logout}><Submit className="small ghost" pendingText={t("Keluar…", "Signing out…")}>{t("Keluar", "Sign out")}</Submit></form>
          </div>
        </section>
        <form className="panel" action={changeOwnPassword}>
          <h2>{t("Ubah kata sandi", "Change password")}</h2>
          <label htmlFor="c">{t("Kata sandi saat ini", "Current password")}</label>
          <input id="c" name="current" type="password" required autoComplete="current-password" />
          <label htmlFor="p">{t("Kata sandi baru (minimal 10 karakter)", "New password (at least 10 characters)")}</label>
          <input id="p" name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" />
          <label htmlFor="p2">{t("Konfirmasi kata sandi baru", "Confirm new password")}</label>
          <input id="p2" name="password2" type="password" required minLength={10} maxLength={200} autoComplete="new-password" />
          <div className="actions"><Submit pendingText={t("Menyimpan…", "Saving…")}>{t("Ubah kata sandi", "Change password")}</Submit></div>
        </form>
      </div>
      <PushPanel />
      <WaPanel userId={u.id} />
      {isSuperAdmin(u) && <WaSetupPanel />}
      {isSuperAdmin(u) && <ReplizPanel />}
      {isSuperAdmin(u) && <BackupPanel />}
    </>
  );
}

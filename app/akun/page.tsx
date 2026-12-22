import { isSuperAdmin, requireUser } from "@/lib/auth";
import { USER_AGENCIES, USER_ROLES } from "@/lib/users";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import Link from "next/link";
import { PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { AvatarUpload } from "@/lib/ui/AvatarUpload";
import { avatarUrl } from "@/lib/avatars";
import { BACKUP_KEEP_DAYS, backupStatus } from "@/lib/backup";
import { db } from "@/lib/db";
import { objectStore } from "@/lib/storage";
import { addDays, fmtBytes, todayWIB } from "@/lib/util";
import { changeOwnPassword, deleteAvatar, logoutWaNumber, makeWaCode, startWaBridge, stopWaBridge, unlinkWa, uploadAvatar } from "./actions";
import { getLink, linkedNumber, soraNumber, waEnabled } from "@/lib/whatsapp";
import { waStatus } from "@/lib/waProcess";
import { AutoRefresh } from "@/lib/ui/AutoRefresh";
import QRCode from "qrcode";
import { logout } from "../actions";

export const metadata = { title: "Akun · Narta Dev" };

const wib = (iso: string) => new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Status backup database ke luar server. Hanya untuk super admin: backup yang diam-diam gagal harus terlihat. */
function BackupPanel() {
  const on = objectStore() !== null;
  const s = backupStatus(db());
  // Lebih dari sehari tanpa backup baru = ada yang salah walau tidak ada pesan gagal (mis. proses tidak pernah memeriksa).
  const stale = on && s.lastDate !== null && s.lastDate < addDays(todayWIB(), -1);
  return (
    <section className="panel" aria-label="Backup database">
      <h2>Backup database</h2>
      {!on ? (
        <p className="muted">Backup ke luar server belum aktif. Backup harian di server tetap jalan.</p>
      ) : s.lastAt ? (
        <p className={stale ? "overdue" : "muted"}>
          Terakhir sukses {wib(s.lastAt)} WIB{s.lastBytes ? ` (${fmtBytes(s.lastBytes)})` : ""}. Disimpan {BACKUP_KEEP_DAYS} hari.
          {stale && " Udah lebih dari sehari nggak ada backup baru."}
        </p>
      ) : (
        <p className="muted">Belum ada backup ke luar server.</p>
      )}
      {on && s.error && <div className="alert err">Backup terakhir gagal{s.errorAt ? ` (${wib(s.errorAt)} WIB)` : ""}: {s.error} Dicoba lagi tiap jam.</div>}
    </section>
  );
}

/** Sora lewat WhatsApp: tautkan nomor dengan mengirim kode dari WA sendiri (lib/whatsapp.ts). */
function WaPanel({ userId }: { userId: number }) {
  const sora = soraNumber(db());
  if (!sora || !waEnabled(db())) return null;
  const l = getLink(db(), userId);
  const code = l?.code && l.code_expires && new Date(`${l.code_expires.replace(" ", "T")}Z`) > new Date() ? `SORA-${l.code}` : null;
  const chat = `https://wa.me/${sora}`;
  return (
    <section className="panel wa" id="wa" aria-label="WhatsApp Sora">
      <h2>Sora di WhatsApp</h2>
      {l?.jid && <p>Terhubung{linkedNumber(l) ? ` ke ${linkedNumber(l)}` : ""}. Chat Sora di <a href={chat} target="_blank" rel="noreferrer">+{sora}</a>.</p>}
      {code ? (
        <>
          <p>Kirim kode ini ke Sora dari WhatsApp kamu. Berlaku 15 menit.</p>
          <p className="wa-code">{code}</p>
          <div className="actions">
            <a className="btn" href={`${chat}?text=${encodeURIComponent(code)}`} target="_blank" rel="noreferrer">Kirim lewat WhatsApp</a>
            <form action={makeWaCode}><Submit className="ghost" pendingText="Membuat…">Kode baru</Submit></form>
          </div>
        </>
      ) : (
        <div className="actions">
          <form action={makeWaCode}><Submit className={l?.jid ? "ghost small" : undefined} pendingText="Membuat…">{l?.jid ? "Ganti nomor" : "Hubungkan WhatsApp"}</Submit></form>
          {l?.jid && <form action={unlinkWa}><Submit className="ghost small" pendingText="Memutus…">Putuskan</Submit></form>}
        </div>
      )}
    </section>
  );
}

/** Super admin: nyalakan jembatan WhatsApp dan tautkan nomor Sora dengan scan QR (lib/waProcess.ts). */
async function WaSetupPanel() {
  const on = waEnabled(db());
  const s = waStatus();
  const qr = on && s.state === "qr" && s.qr ? await QRCode.toDataURL(s.qr, { margin: 2, width: 560 }) : null;
  return (
    <section className="panel wa-setup" aria-label="Pengaturan WhatsApp Sora">
      <h2>Nomor WhatsApp Sora</h2>
      {on && s.state !== "tersambung" && <AutoRefresh ms={3000} />}
      {!on ? (
        <>
          {s.error && <div className="alert err">{s.error}</div>}
          <div className="actions"><form action={startWaBridge}><Submit pendingText="Menyalakan…">Tampilkan QR</Submit></form></div>
        </>
      ) : (
        <>
          {qr ? (
            <>
              <p>Di HP nomor khusus Sora: WhatsApp &gt; Perangkat tertaut &gt; Tautkan perangkat, lalu scan.</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="wa-qr" src={qr} width={280} height={280} alt="Kode QR untuk menautkan WhatsApp Sora" />
            </>
          ) : s.state === "tersambung" ? (
            <p>Tersambung{s.me ? ` di ${s.me}` : ""}.</p>
          ) : s.state === "galat" ? (
            <div className="alert err">{s.error}</div>
          ) : (
            <p className="muted">Menyambung ke WhatsApp…</p>
          )}
          <div className="actions">
            {s.state === "tersambung" && (
              <form action={logoutWaNumber}><Submit className="ghost small" pendingText="Melepas…" confirmText="Lepas nomor ini dari Sora?">Ganti nomor</Submit></form>
            )}
            <form action={stopWaBridge}><Submit className="ghost small" pendingText="Mematikan…">Matikan</Submit></form>
          </div>
        </>
      )}
    </section>
  );
}

export default async function AkunPage({ searchParams }: { searchParams: SearchParams }) {
  const u = await requireUser();
  return (
    <>
      <PageHeader title="Akun" icon="account" color="#8e8e93" />
      <Flash searchParams={searchParams} />
      <div className="grid2 akun">
        <section className="panel me" aria-label="Profil">
          <AvatarUpload key={u.avatar ?? ""} name={u.name} photo={avatarUrl(u.id, u.avatar)} upload={uploadAvatar} remove={deleteAvatar}>
            <h2>{u.name}</h2>
            <p className="muted">{u.email}</p>
          </AvatarUpload>
          <dl className="facts">
            <div><dt>Divisi</dt><dd>{USER_AGENCIES[u.agency]}</dd></div>
            <div><dt>Peran</dt><dd>{USER_ROLES[u.role]}</dd></div>
          </dl>
          <div className="me-foot">
            {isSuperAdmin(u) && <Link className="btn ghost small" href="/karyawan">Kelola karyawan</Link>}
            {isSuperAdmin(u) && <Link className="btn ghost small" href="/pemakaian-ai">Pemakaian AI</Link>}
            <form action={logout}><Submit className="small ghost" pendingText="Keluar…">Keluar</Submit></form>
          </div>
        </section>
        <form className="panel" action={changeOwnPassword}>
          <h2>Ganti password</h2>
          <label htmlFor="c">Password sekarang</label>
          <input id="c" name="current" type="password" required autoComplete="current-password" />
          <label htmlFor="p">Password baru (min. 10 karakter)</label>
          <input id="p" name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" />
          <label htmlFor="p2">Ulangi password baru</label>
          <input id="p2" name="password2" type="password" required minLength={10} maxLength={200} autoComplete="new-password" />
          <div className="actions"><Submit pendingText="Mengganti…">Ganti password</Submit></div>
        </form>
      </div>
      <WaPanel userId={u.id} />
      {isSuperAdmin(u) && <WaSetupPanel />}
      {isSuperAdmin(u) && <BackupPanel />}
    </>
  );
}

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
import { changeOwnPassword, deleteAvatar, uploadAvatar } from "./actions";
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
        <p className="muted">Backup ke luar server belum aktif karena penyimpanan berkas belum diatur (lihat README, bagian Berkas proyek). Backup harian di server tetap berjalan.</p>
      ) : s.lastAt ? (
        <p className={stale ? "overdue" : "muted"}>
          Terakhir berhasil {wib(s.lastAt)} WIB{s.lastBytes ? ` (${fmtBytes(s.lastBytes)})` : ""}. Satu salinan per hari di penyimpanan berkas, disimpan {BACKUP_KEEP_DAYS} hari.
          {stale && " Sudah lebih dari sehari tanpa backup baru."}
        </p>
      ) : (
        <p className="muted">Belum ada backup ke luar server. Backup pertama berjalan sekitar satu menit setelah server mulai.</p>
      )}
      {on && s.error && <div className="alert err">Percobaan terakhir gagal{s.errorAt ? ` (${wib(s.errorAt)} WIB)` : ""}: {s.error} Dicoba lagi otomatis tiap jam.</div>}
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
            <form action={logout}><Submit className="small ghost" pendingText="Keluar">Keluar</Submit></form>
          </div>
        </section>
        <form className="panel" action={changeOwnPassword}>
          <h2>Ganti password</h2>
          <p className="muted">Setelah diganti, sesi di perangkat lain otomatis keluar.</p>
          <label htmlFor="c">Password saat ini</label>
          <input id="c" name="current" type="password" required autoComplete="current-password" />
          <label htmlFor="p">Password baru (minimal 10 karakter)</label>
          <input id="p" name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" />
          <label htmlFor="p2">Ulangi password baru</label>
          <input id="p2" name="password2" type="password" required minLength={10} maxLength={200} autoComplete="new-password" />
          <div className="actions"><Submit pendingText="Mengganti">Ganti password</Submit></div>
        </form>
      </div>
      {isSuperAdmin(u) && <BackupPanel />}
    </>
  );
}

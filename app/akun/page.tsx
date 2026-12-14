import { isSuperAdmin, requireUser } from "@/lib/auth";
import { USER_AGENCIES, USER_ROLES } from "@/lib/users";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import Link from "next/link";
import { PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { AvatarUpload } from "@/lib/ui/AvatarUpload";
import { avatarUrl } from "@/lib/avatars";
import { changeOwnPassword, deleteAvatar, uploadAvatar } from "./actions";
import { logout } from "../actions";

export const metadata = { title: "Akun · Narta Dev" };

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
    </>
  );
}

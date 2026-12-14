import { isSuperAdmin, requireUser } from "@/lib/auth";
import { USER_AGENCIES, USER_ROLES } from "@/lib/users";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import Link from "next/link";
import { PageHeader } from "@/lib/ui/Page";
import { Avatar } from "@/lib/ui/Avatar";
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
      <div className="panel">
        <div className="ph2" style={{ margin: 0 }}>
          <div>
            <div className="me-head"><Avatar name={u.name} photo={avatarUrl(u.id, u.avatar)} size={56} /><b>{u.name}</b></div>
            <p className="muted" style={{ margin: "8px 0 0" }}>{u.email} · {USER_AGENCIES[u.agency]} · {USER_ROLES[u.role]}</p>
          </div>
          <div className="row">
            {isSuperAdmin(u) && <Link className="btn ghost small" href="/karyawan">Kelola karyawan</Link>}
            <form action={logout}><Submit className="small ghost" pendingText="Keluar">Keluar</Submit></form>
          </div>
        </div>
      </div>
      <section className="panel">
        <h2>Foto profil</h2>
        <AvatarUpload key={u.avatar ?? ""} name={u.name} photo={avatarUrl(u.id, u.avatar)} upload={uploadAvatar} remove={deleteAvatar} />
      </section>
      <form className="panel" action={changeOwnPassword} style={{ maxWidth: 480 }}>
        <h2>Ganti password</h2>
        <label htmlFor="c">Password saat ini</label>
        <input id="c" name="current" type="password" required autoComplete="current-password" />
        <label htmlFor="p">Password baru (minimal 10 karakter)</label>
        <input id="p" name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" />
        <label htmlFor="p2">Ulangi password baru</label>
        <input id="p2" name="password2" type="password" required minLength={10} maxLength={200} autoComplete="new-password" />
        <div className="actions"><Submit pendingText="Mengganti">Ganti password</Submit></div>
      </form>
    </>
  );
}

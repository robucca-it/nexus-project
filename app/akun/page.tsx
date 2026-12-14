import { isSuperAdmin, requireUser } from "@/lib/auth";
import { USER_AGENCIES, USER_ROLES } from "@/lib/users";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import Link from "next/link";
import { PageHeader } from "@/lib/ui/Page";
import { Avatar } from "@/lib/ui/Avatar";
import { Submit } from "@/lib/ui/Submit";
import { AVATAR_COLORS, AVATARS, avatarLabel, avatarOf, avatarSrc } from "@/lib/avatars";
import { changeAvatar, changeOwnPassword } from "./actions";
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
            <div className="me-head"><Avatar name={u.name} emoji={u.avatar} size={56} /><b>{u.name}</b></div>
            <p className="muted" style={{ margin: "8px 0 0" }}>{u.email} · {USER_AGENCIES[u.agency]} · {USER_ROLES[u.role]}</p>
          </div>
          <div className="row">
            {isSuperAdmin(u) && <Link className="btn ghost small" href="/karyawan">Kelola karyawan</Link>}
            <form action={logout}><Submit className="small ghost" pendingText="Keluar">Keluar</Submit></form>
          </div>
        </div>
      </div>
      <form className="panel" action={changeAvatar} key={u.avatar ?? ""}>
        <h2>Foto profil</h2>
        <p className="muted">Pilih ikon. Tampil di sidebar, dashboard, dan daftar karyawan.</p>
        {Object.entries(AVATAR_COLORS).map(([c, label]) => (
          <fieldset className="avpick" key={c}>
            <legend>{label}</legend>
            {AVATARS.filter((a) => a.startsWith(`${c}-`)).map((a) => (
              <label key={a} title={avatarLabel(a)}>
                <input type="radio" name="avatar" value={a} defaultChecked={avatarOf(u.name, u.avatar) === a} />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <span className="av ic" aria-hidden="true"><img src={avatarSrc(a)} alt="" loading="lazy" /></span>
                <span className="sr">{avatarLabel(a)}</span>
              </label>
            ))}
          </fieldset>
        ))}
        <div className="actions">
          <Submit pendingText="Menyimpan">Simpan foto profil</Submit>
          {u.avatar && <Submit className="ghost" name="reset" value="1" formNoValidate pendingText="Mengembalikan">Pakai bawaan</Submit>}
        </div>
      </form>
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

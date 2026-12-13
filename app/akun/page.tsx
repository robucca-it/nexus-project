import { requireUser } from "@/lib/auth";
import { USER_AGENCIES, USER_ROLES } from "@/lib/users";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { changeOwnPassword } from "./actions";

export const metadata = { title: "Akun · Narta Dev" };

export default async function AkunPage({ searchParams }: { searchParams: SearchParams }) {
  const u = await requireUser();
  return (
    <>
      <h1>Akun</h1>
      <Flash searchParams={searchParams} />
      <div className="panel">
        <p><b>{u.name}</b> · {u.email}</p>
        <p className="muted">{USER_AGENCIES[u.agency]} · {USER_ROLES[u.role]}</p>
      </div>
      <form className="panel" action={changeOwnPassword} style={{ maxWidth: 480 }}>
        <h2>Ganti password</h2>
        <label htmlFor="c">Password saat ini</label>
        <input id="c" name="current" type="password" required autoComplete="current-password" />
        <label htmlFor="p">Password baru (minimal 10 karakter)</label>
        <input id="p" name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" />
        <label htmlFor="p2">Ulangi password baru</label>
        <input id="p2" name="password2" type="password" required minLength={10} maxLength={200} autoComplete="new-password" />
        <div style={{ marginTop: 12 }}><button>Ganti password</button></div>
      </form>
    </>
  );
}

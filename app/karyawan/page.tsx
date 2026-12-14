import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { USER_AGENCIES, USER_ROLES } from "@/lib/users";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { PageHeader } from "@/lib/ui/Page";
import { Named } from "@/lib/ui/Avatar";
import { avatarUrl } from "@/lib/avatars";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { createEmployee } from "./actions";

export const metadata = { title: "Karyawan · Narta Dev" };

type Row = { id: number; name: string; avatar: string | null; email: string; agency: keyof typeof USER_AGENCIES; role: keyof typeof USER_ROLES; open_tasks: number };

export default async function KaryawanPage({ searchParams }: { searchParams: SearchParams }) {
  const me = await requireSuperAdmin();
  const rows = db()
    .prepare(
      `SELECT u.id, u.name, u.avatar, u.email, u.agency, u.role,
         (SELECT COUNT(*) FROM tasks t WHERE t.assignee_id=u.id AND t.status!='selesai') AS open_tasks
       FROM users u ORDER BY u.agency, u.name`,
    )
    .all() as Row[];
  return (
    <>
      <PageHeader title="Karyawan" icon="people" color="#af52de" sub={`${rows.length} akun`} />
      <Flash searchParams={searchParams} />
      <details className="disc">
        <summary><Icon name="plus" />Tambah karyawan<span className="muted">Akun baru dengan password awal</span></summary>
        <form className="disc-b" action={createEmployee}>
          <div className="grid3">
            <div><label htmlFor="n">Nama</label><input id="n" name="name" required maxLength={100} /></div>
            <div><label htmlFor="e">Email</label><input id="e" name="email" type="email" required maxLength={200} autoComplete="off" /></div>
            <div><label htmlFor="p">Password awal (minimal 10 karakter)</label><input id="p" name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" /></div>
            <div><label htmlFor="a">Divisi</label>
              <select id="a" name="agency" defaultValue="NRT">{Object.entries(USER_AGENCIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><label htmlFor="r">Peran</label>
              <select id="r" name="role" defaultValue="staff">{Object.entries(USER_ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          </div>
          <div className="actions"><Submit pendingText="Menambah">Tambah karyawan</Submit></div>
        </form>
      </details>
      <div className="panel">
        <table className="rt">
          <thead><tr><th>Nama</th><th>Email</th><th>Divisi</th><th>Peran</th><th>Tugas terbuka</th><th><span className="muted" style={{ position: "absolute", clipPath: "inset(50%)" }}>Aksi</span></th></tr></thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id}>
                <td className="pri"><Named name={u.name} photo={avatarUrl(u.id, u.avatar)} />{u.id === me.id ? <span className="muted" style={{ fontWeight: 400 }}> (Anda)</span> : null}</td>
                <td data-l="Email">{u.email}</td>
                <td data-l="Divisi">{USER_AGENCIES[u.agency] ?? u.agency}</td>
                <td data-l="Peran">{USER_ROLES[u.role] ?? u.role}</td>
                <td data-l="Tugas terbuka" className="num">{u.open_tasks}</td>
                <td><Link href={`/karyawan/${u.id}`}>Edit</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted" style={{ marginTop: 14 }}>Super admin (Semua divisi + Admin) melihat kedua divisi dan mengelola karyawan. Karyawan lain hanya melihat data divisinya.</p>
      </div>
    </>
  );
}

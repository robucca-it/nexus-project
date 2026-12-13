import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { USER_AGENCIES, USER_ROLES } from "@/lib/users";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { createEmployee } from "./actions";

export const metadata = { title: "Karyawan · Narta Dev" };

type Row = { id: number; name: string; email: string; agency: keyof typeof USER_AGENCIES; role: keyof typeof USER_ROLES; open_tasks: number };

export default async function KaryawanPage({ searchParams }: { searchParams: SearchParams }) {
  const me = await requireSuperAdmin();
  const rows = db()
    .prepare(
      `SELECT u.id, u.name, u.email, u.agency, u.role,
         (SELECT COUNT(*) FROM tasks t WHERE t.assignee_id=u.id AND t.status!='selesai') AS open_tasks
       FROM users u ORDER BY u.agency, u.name`,
    )
    .all() as Row[];
  return (
    <>
      <h1 className="ti" style={{ "--c": "#af52de" } as React.CSSProperties}><Icon name="people" />Karyawan</h1>
      <Flash searchParams={searchParams} />
      <div className="panel">
        <table>
          <thead><tr><th>Nama</th><th>Email</th><th>Divisi</th><th>Peran</th><th>Tugas terbuka</th><th></th></tr></thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id}>
                <td>{u.name}{u.id === me.id ? <span className="muted"> (Anda)</span> : null}</td>
                <td>{u.email}</td>
                <td>{USER_AGENCIES[u.agency] ?? u.agency}</td>
                <td>{USER_ROLES[u.role] ?? u.role}</td>
                <td>{u.open_tasks}</td>
                <td><Link href={`/karyawan/${u.id}`}>Edit</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted">Super admin (Semua divisi + Admin) melihat kedua divisi dan mengelola karyawan. Karyawan lain hanya melihat data divisinya.</p>
      </div>
      <form className="panel" action={createEmployee}>
        <h2>Tambah karyawan</h2>
        <div className="grid3">
          <div><label htmlFor="n">Nama</label><input id="n" name="name" required maxLength={100} /></div>
          <div><label htmlFor="e">Email</label><input id="e" name="email" type="email" required maxLength={200} autoComplete="off" /></div>
          <div><label htmlFor="p">Password awal</label><input id="p" name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" /></div>
          <div><label htmlFor="a">Divisi</label>
            <select id="a" name="agency" defaultValue="NRT">{Object.entries(USER_AGENCIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div><label htmlFor="r">Peran</label>
            <select id="r" name="role" defaultValue="staff">{Object.entries(USER_ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        </div>
        <div style={{ marginTop: 12 }}><button>Tambah karyawan</button></div>
      </form>
    </>
  );
}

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
import { getT, pageTitle } from "@/lib/i18nServer";
import { m, plural } from "@/lib/i18n";

export const generateMetadata = pageTitle(m("Karyawan", "Employees"));

type Row = { id: number; name: string; avatar: string | null; email: string; agency: keyof typeof USER_AGENCIES; role: keyof typeof USER_ROLES; open_tasks: number };

export default async function KaryawanPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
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
      <PageHeader title={t("Karyawan", "Employees")} icon="people" color="#af52de" sub={t(`${rows.length} akun`, `${rows.length} ${plural(rows.length, "account")}`)} />
      <Flash searchParams={searchParams} />
      <details className="disc">
        <summary><Icon name="plus" />{t("Tambah karyawan", "Add employee")}</summary>
        <form className="disc-b" action={createEmployee}>
          <div className="grid3">
            <div><label htmlFor="n">{t("Nama", "Name")}</label><input id="n" name="name" required maxLength={100} /></div>
            <div><label htmlFor="e">Email</label><input id="e" name="email" type="email" required maxLength={200} autoComplete="off" /></div>
            <div><label htmlFor="p">{t("Kata sandi awal (minimal 10 karakter)", "Initial password (at least 10 characters)")}</label><input id="p" name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" /></div>
            <div className="w6"><label htmlFor="a">{t("Divisi", "Division")}</label>
              <select id="a" name="agency" defaultValue="NRT">{Object.entries(USER_AGENCIES).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></div>
            <div className="w6"><label htmlFor="r">{t("Peran", "Role")}</label>
              <select id="r" name="role" defaultValue="staff">{Object.entries(USER_ROLES).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></div>
          </div>
          <div className="actions"><Submit pendingText={t("Menambah…", "Adding…")}>{t("Tambah karyawan", "Add employee")}</Submit></div>
        </form>
      </details>
      <div className="panel">
        <table className="rt">
          <thead><tr><th>{t("Nama", "Name")}</th><th>Email</th><th>{t("Divisi", "Division")}</th><th>{t("Peran", "Role")}</th><th>{t("Tugas terbuka", "Open tasks")}</th><th><span className="muted" style={{ position: "absolute", clipPath: "inset(50%)" }}>{t("Aksi", "Actions")}</span></th></tr></thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id}>
                <td className="pri"><Named name={u.name} photo={avatarUrl(u.id, u.avatar)} />{u.id === me.id ? <span className="muted" style={{ fontWeight: 400 }}>{t(" (Anda)", " (you)")}</span> : null}</td>
                <td data-l="Email" className="nl">{u.email}</td>
                <td data-l={t("Divisi", "Division")} className="nl">{t(USER_AGENCIES[u.agency] ?? u.agency)}</td>
                <td data-l={t("Peran", "Role")} className="nl">{t(USER_ROLES[u.role] ?? u.role)}</td>
                <td data-l={t("Tugas terbuka", "Open tasks")} className="num">{u.open_tasks}</td>
                <td className="m-act"><Link href={`/karyawan/${u.id}`}>{t("Ubah", "Edit")}</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

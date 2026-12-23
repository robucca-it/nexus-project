import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { USER_AGENCIES, USER_ROLES } from "@/lib/users";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { deleteEmployee, resetEmployeePassword, updateEmployee } from "../actions";
import { getT } from "@/lib/i18nServer";

type User = { id: number; name: string; email: string; agency: string; role: string };

export default async function KaryawanEdit({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const t = await getT();
  const me = await requireSuperAdmin();
  const { id } = await params;
  const u = db().prepare("SELECT id, name, email, agency, role FROM users WHERE id=?").get(Number(id)) as User | undefined;
  if (!u) notFound();
  const self = u.id === me.id;
  return (
    <>
      <PageHeader back={{ href: "/karyawan", label: t("Karyawan", "Employees") }} title={u.name} sub={u.email} />
      <Flash searchParams={searchParams} />
      <form className="panel" action={updateEmployee} key={`${u.agency}|${u.role}`}>
        <h2>{t("Data karyawan", "Employee details")}</h2>
        <input type="hidden" name="id" value={u.id} />
        <div className="grid2">
          <div><label htmlFor="n">{t("Nama", "Name")}</label><input id="n" name="name" defaultValue={u.name} required maxLength={100} /></div>
          <div><label htmlFor="e">Email</label><input id="e" name="email" type="email" defaultValue={u.email} required maxLength={200} /></div>
          <div className="w6"><label htmlFor="a">{t("Divisi", "Division")}</label>
            <select id="a" name="agency" defaultValue={u.agency}>{Object.entries(USER_AGENCIES).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></div>
          <div className="w6"><label htmlFor="r">{t("Peran", "Role")}</label>
            <select id="r" name="role" defaultValue={u.role}>{Object.entries(USER_ROLES).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></div>
        </div>
        <div className="actions"><Submit pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit></div>
      </form>

      <form className="panel" action={resetEmployeePassword}>
        <h2>{t("Atur ulang kata sandi", "Reset password")}</h2>
        <input type="hidden" name="id" value={u.id} />
        <label htmlFor="p">{t("Kata sandi baru", "New password")}</label>
        <input id="p" name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" />
        <p className="muted">{t("Semua sesi karyawan ini akan diakhiri", "All of this employee's sessions will be signed out")}{self ? t(", termasuk sesi Anda", ", including yours") : ""}.</p>
        <div className="actions"><Submit className="ghost" pendingText={t("Menyimpan…", "Saving…")}>{t("Ubah kata sandi", "Change password")}</Submit></div>
      </form>

      {!self && (
        <form className="panel" action={deleteEmployee}>
          <h2>{t("Hapus karyawan", "Delete employee")}</h2>
          <input type="hidden" name="id" value={u.id} />
          <p>{t("Akun dihapus permanen. Data proyek tetap tersimpan.", "The account is permanently deleted. Project data is retained.")}</p>
          <label className="check"><input type="checkbox" name="confirm" required />{t(" Saya yakin ingin menghapus ", " I confirm the deletion of ")}{u.name}</label>
          <div className="actions"><Submit className="danger" pendingText={t("Menghapus…", "Deleting…")}>{t("Hapus karyawan", "Delete employee")}</Submit></div>
        </form>
      )}
    </>
  );
}

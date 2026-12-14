import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { USER_AGENCIES, USER_ROLES } from "@/lib/users";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { PageHeader } from "@/lib/ui/Page";
import { Submit } from "@/lib/ui/Submit";
import { deleteEmployee, resetEmployeePassword, updateEmployee } from "../actions";

type User = { id: number; name: string; email: string; agency: string; role: string };

export default async function KaryawanEdit({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const me = await requireSuperAdmin();
  const { id } = await params;
  const u = db().prepare("SELECT id, name, email, agency, role FROM users WHERE id=?").get(Number(id)) as User | undefined;
  if (!u) notFound();
  const self = u.id === me.id;
  return (
    <>
      <PageHeader back={{ href: "/karyawan", label: "Karyawan" }} title={u.name} sub={u.email} />
      <Flash searchParams={searchParams} />
      <form className="panel" action={updateEmployee} key={`${u.agency}|${u.role}`}>
        <h2>Data karyawan</h2>
        <input type="hidden" name="id" value={u.id} />
        <div className="grid2">
          <div><label htmlFor="n">Nama</label><input id="n" name="name" defaultValue={u.name} required maxLength={100} /></div>
          <div><label htmlFor="e">Email</label><input id="e" name="email" type="email" defaultValue={u.email} required maxLength={200} /></div>
          <div><label htmlFor="a">Divisi</label>
            <select id="a" name="agency" defaultValue={u.agency}>{Object.entries(USER_AGENCIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div><label htmlFor="r">Peran</label>
            <select id="r" name="role" defaultValue={u.role}>{Object.entries(USER_ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        </div>
        <p className="muted">Perubahan divisi langsung berlaku di sesi yang sedang terbuka.</p>
        <div className="actions"><Submit pendingText="Menyimpan">Simpan</Submit></div>
      </form>

      <form className="panel" action={resetEmployeePassword}>
        <h2>Atur ulang password</h2>
        <input type="hidden" name="id" value={u.id} />
        <label htmlFor="p">Password baru</label>
        <input id="p" name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" />
        <p className="muted">Semua sesi karyawan ini akan keluar{self ? ", termasuk sesi Anda" : ""}. Untuk password Anda sendiri, pakai menu <Link href="/akun">Akun</Link>.</p>
        <div className="actions"><Submit className="ghost" pendingText="Mengganti">Ganti password</Submit></div>
      </form>

      {!self && (
        <form className="panel" action={deleteEmployee}>
          <h2>Hapus karyawan</h2>
          <input type="hidden" name="id" value={u.id} />
          <p>Akun dihapus permanen dan langsung tidak bisa masuk. Tugasnya menjadi tanpa PIC dan lead-nya tanpa pemilik; data proyek tetap ada.</p>
          <label className="check"><input type="checkbox" name="confirm" required /> Saya yakin ingin menghapus {u.name}</label>
          <div className="actions"><Submit className="danger" pendingText="Menghapus">Hapus karyawan</Submit></div>
        </form>
      )}
    </>
  );
}

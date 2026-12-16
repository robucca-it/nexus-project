import Link from "next/link";
import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { type Agency, CONTENT_STATUSES, MAX_FILE_BYTES, PROJECT_KINDS, PROJECT_STATUSES, TASK_STATUSES, isKey } from "@/lib/config";
import { listFiles } from "@/lib/files";
import { objectStore } from "@/lib/storage";
import { fmtBytes, fmtDate, todayWIB } from "@/lib/util";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader, StatusTag } from "@/lib/ui/Page";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { featureHref, featuresFor } from "@/lib/features";
import { FileUpload } from "@/lib/ui/FileUpload";
import { deleteFile } from "../../files/actions";
import {
  addTask, aiDraftReport, aiPlanTasks, deleteProjectAction, deleteTask, saveReport, updateProject, updateTask,
} from "../../actions";
import { deleteSummary, mayDeleteProject } from "@/lib/projectDelete";
import { brandOptionsFor } from "@/lib/brands";
import { setProjectBrandAction } from "../../brands/actions";

type Project = {
  id: number; code: string; agency: string; title: string; kind: keyof typeof PROJECT_KINDS; status: string;
  scope: string | null; dp_received: number; revision_limit: number | null; start_date: string | null;
  due_date: string | null; client: string; brand_id: number | null; brand: string | null;
};

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id } = await params;
  const conn = db();
  const p = conn
    .prepare("SELECT p.*, c.name AS client, b.name AS brand FROM projects p JOIN clients c ON c.id=p.client_id LEFT JOIN brands b ON b.id=p.brand_id WHERE p.id=?")
    .get(Number(id)) as Project | undefined;
  if (!p || !canAccess(user, p.agency)) notFound();
  const brandOptions = brandOptionsFor(conn, user, p.agency as Agency);
  // PIC hanya dari divisi proyek ini atau super admin.
  const users = conn.prepare("SELECT id, name FROM users WHERE agency IN (?, 'ALL') ORDER BY name").all(p.agency) as { id: number; name: string }[];
  const tasks = conn
    .prepare("SELECT * FROM tasks WHERE project_id=? ORDER BY status='selesai', due_date IS NULL, due_date, id")
    .all(p.id) as { id: number; title: string; status: string; assignee_id: number | null; due_date: string | null; ai_generated: number }[];
  const reports = conn
    .prepare("SELECT id, period, body FROM reports WHERE project_id=? ORDER BY period DESC")
    .all(p.id) as { id: number; period: string; body: string }[];
  const files = listFiles(conn, p.id);
  const storageOn = objectStore() !== null;
  // Sebelum penyimpanan diatur, panel Berkas hanya terlihat super admin (berisi petunjuk pengaturan).
  const showFiles = storageOn || files.count > 0 || isSuperAdmin(user);
  const today = todayWIB();
  const thisMonth = today.slice(0, 7);
  const contentCounts = Object.fromEntries(
    (conn
      .prepare("SELECT status, COUNT(*) AS n FROM content_items WHERE project_id=? AND substr(publish_date,1,7)=? GROUP BY status")
      .all(p.id, thisMonth) as { status: string; n: number }[]).map((r) => [r.status, r.n]),
  ) as Record<string, number>;

  const mods = featuresFor(p.agency as Agency).map((f) => ({ href: featureHref(p.id, f, thisMonth), label: f.label, note: f.note, ai: f.ai }));
  const canDelete = mayDeleteProject(user);
  const toDelete = canDelete ? deleteSummary(conn, p.id) : [];
  const doneCount = tasks.filter((t) => t.status === "selesai").length;
  const overdue = !!p.due_date && p.due_date < today && p.status !== "selesai" && p.status !== "batal";

  return (
    <>
      <PageHeader back={{ href: "/projects", label: "Proyek" }} title={p.title}
        sub={<><AgencyTag agency={p.agency} /><span className="num">{p.code}</span><span>{p.client}</span></>} />
      <Flash searchParams={searchParams} />

      {/* Pintu ke semua fitur proyek ini. Sengaja berupa kartu berketerangan, bukan tombol kecil di kepala halaman: fitur per divisi harus terlihat tanpa dicari. */}
      <nav className="mods" aria-label="Fitur proyek">
        {mods.map((m) => (
          <Link key={m.href} href={m.href}>
            <b>{m.ai && <Icon name="sparkle" />}{m.label}</b>
            <span>{m.note}</span>
          </Link>
        ))}
      </nav>

      <div className="panel">
        <dl className="facts">
          <div><dt>Status</dt><dd><StatusTag status={p.status} label={isKey(PROJECT_STATUSES, p.status) ? PROJECT_STATUSES[p.status] : p.status} /></dd></div>
          <div><dt>DP</dt><dd>{p.dp_received ? <span className="tag dot t-green">Diterima</span> : <span className="tag over">Belum diterima</span>}</dd></div>
          <div><dt>Tenggat</dt><dd className={overdue ? "overdue" : undefined}>{fmtDate(p.due_date, true)}{overdue ? " · lewat" : ""}</dd></div>
          <div><dt>Jenis</dt><dd>{PROJECT_KINDS[p.kind]}</dd></div>
          <div><dt>Tugas</dt><dd className="num">{doneCount}/{tasks.length} selesai</dd></div>
          <div><dt>Brand</dt><dd>{p.brand_id && p.brand ? <Link href={`/brands/${p.brand_id}`}>{p.brand}</Link> : <span className="muted">Belum ada</span>}</dd></div>
        </dl>
      </div>

      <details className="disc chev">
        <summary><Icon name="chevron" />Ubah detail proyek<span className="muted">Status, tanggal, scope, DP, brand</span></summary>
        <form className="disc-b" action={updateProject} key={`${p.status}|${p.dp_received}`}>
          <input type="hidden" name="id" value={p.id} />
          <div className="grid3">
            <div><label htmlFor="f-title">Judul</label><input id="f-title" name="title" defaultValue={p.title} /></div>
            <div><label htmlFor="f-status">Status</label>
              <select id="f-status" name="status" defaultValue={p.status}>{Object.entries(PROJECT_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><label htmlFor="f-rev">Batas revisi</label><input id="f-rev" type="number" min={0} inputMode="numeric" name="revision_limit" defaultValue={p.revision_limit ?? ""} /></div>
            <div><label htmlFor="f-start">Mulai</label><input id="f-start" type="date" name="start_date" defaultValue={p.start_date ?? ""} /></div>
            <div><label htmlFor="f-due">Tenggat</label><input id="f-due" type="date" name="due_date" defaultValue={p.due_date ?? ""} /></div>
          </div>
          <label htmlFor="f-scope">Scope</label><textarea id="f-scope" name="scope" defaultValue={p.scope ?? ""} />
          <div className="actions">
            <label className="check"><input type="checkbox" name="dp_received" defaultChecked={!!p.dp_received} /> DP sudah diterima</label>
            <label className="check"><input type="checkbox" name="override_dp" /> Lanjut tanpa DP (disetujui)</label>
          </div>
          <div className="actions"><Submit pendingText="Menyimpan">Simpan perubahan</Submit></div>
        </form>
        {/* Form terpisah: brand diperiksa di lib/brands.ts (divisi sama, brand aktif, boleh dilihat). */}
        <form className="disc-b bm-link" action={setProjectBrandAction} key={`brand|${p.brand_id}`}>
          <input type="hidden" name="project_id" value={p.id} />
          <label htmlFor="f-brand" className="sr">Brand</label>
          <select id="f-brand" name="brand_id" defaultValue={p.brand_id ?? ""}>
            <option value="">Tanpa brand</option>
            {brandOptions.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            {p.brand_id && !brandOptions.some((b) => b.id === p.brand_id) && <option value={p.brand_id}>{p.brand ?? "Brand"} (diarsipkan)</option>}
          </select>
          <Submit className="small" pendingText="Menyimpan">Simpan brand</Submit>
        </form>
      </details>

      <div className="panel">
        <div className="ph2">
          <h2>Tugas</h2>
          <form action={aiPlanTasks}>
            <input type="hidden" name="project_id" value={p.id} />
            <Submit className="ai small" pendingText="AI memecah scope"><Icon name="sparkle" />Pecah scope jadi tugas</Submit>
          </form>
        </div>
        {tasks.length === 0 ? <Empty title="Belum ada tugas">Tambah tugas di bawah, atau minta AI memecah scope menjadi draf tugas.</Empty> : (
          <>
            <div className="trow head" aria-hidden="true"><span>Tugas</span><span>PIC</span><span>Tenggat</span><span>Status</span><span /><span /></div>
            {tasks.map((t) => (
              <div key={t.id} className={`trow${t.status === "selesai" ? " done" : ""}`}>
                <span className="tt">{t.title} {t.ai_generated ? <span className="tag ai">AI</span> : null}</span>
                {/* key: pasang ulang form setelah disimpan; tanpa ini React me-reset pilihan ke nilai lama sampai halaman dimuat ulang. */}
                <form action={updateTask} key={`${t.status}|${t.assignee_id}|${t.due_date}`}>
                  <input type="hidden" name="id" value={t.id} />
                  <select name="assignee_id" defaultValue={t.assignee_id ?? ""} aria-label={`PIC: ${t.title}`}>
                    <option value="">Tanpa PIC</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                  <input type="date" name="due_date" defaultValue={t.due_date ?? ""} aria-label={`Tenggat: ${t.title}`}
                    className={t.due_date && t.due_date < today && t.status !== "selesai" ? "overdue" : undefined} />
                  <select name="status" defaultValue={t.status} aria-label={`Status: ${t.title}`}>
                    {Object.entries(TASK_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                  <Submit className="small ghost save" pendingText="Menyimpan">Simpan</Submit>
                </form>
                <form action={deleteTask}>
                  <input type="hidden" name="id" value={t.id} />
                  <Submit className="ib danger del" aria-label={`Hapus tugas: ${t.title}`} title="Hapus tugas" confirmText={`Hapus tugas "${t.title}"? Tindakan ini tidak bisa dibatalkan.`}><Icon name="trash" /></Submit>
                </form>
              </div>
            ))}
          </>
        )}
        <form action={addTask} className="trow add">
          <input type="hidden" name="project_id" value={p.id} />
          <input name="title" placeholder="Tugas baru" aria-label="Judul tugas baru" required />
          <select name="assignee_id" aria-label="PIC tugas baru"><option value="">Tanpa PIC</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
          <input type="date" name="due_date" aria-label="Tenggat tugas baru" />
          <Submit className="small" pendingText="Menambah"><Icon name="plus" />Tambah</Submit>
        </form>
      </div>

      {showFiles && <div className="panel" id="berkas">
        <div className="ph2">
          <h2>Berkas</h2>
          {files.count > 0 && <span className="muted num">{files.count} berkas · {fmtBytes(files.bytes)}</span>}
        </div>
        {storageOn
          ? <FileUpload projectId={p.id} maxBytes={MAX_FILE_BYTES} latestId={files.rows[0]?.id ?? 0} />
          : <p className="muted">{isSuperAdmin(user)
            ? "Penyimpanan berkas belum aktif: isi S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, dan S3_SECRET_ACCESS_KEY di server (lihat README, bagian Berkas proyek)."
            : "Penyimpanan berkas sedang tidak aktif. Hubungi admin."}</p>}
        {files.count === 0 ? (storageOn && <Empty title="Belum ada berkas">Unggah gambar, PDF, model 3D, atau video proyek ini. Berkas hanya bisa dibuka anggota divisi yang sama.</Empty>) : (
          <table className="rt">
            <thead><tr><th>Berkas</th><th>Ukuran</th><th>Diunggah oleh</th><th>Tanggal</th><th><span className="sr">Hapus</span></th></tr></thead>
            <tbody>
              {files.rows.map((f) => (
                <tr key={f.id}>
                  <td className="pri fname"><a href={`/files/${f.id}`}>{f.name}</a>{f.content_id !== null && <> <span className="tag" title="Dilampirkan ke satu butir konten">lampiran konten</span></>}{f.board === 1 && <> <span className="tag" title="Tampil di moodboard proyek">moodboard</span></>}{f.drawing_id !== null && <> <span className="tag" title="Versi dari satu gambar kerja">gambar kerja</span></>}{f.pano === 1 && <> <span className="tag" title="Panorama di tur 360 proyek">tur 360</span></>}</td>
                  <td data-l="Ukuran" className="num">{fmtBytes(f.size_bytes)}</td>
                  <td data-l="Diunggah oleh">{f.uploader ?? <span className="muted">-</span>}</td>
                  <td data-l="Tanggal" className="num">{fmtDate(f.uploaded_on, true)}</td>
                  <td className="act">
                    <form action={deleteFile}>
                      <input type="hidden" name="id" value={f.id} />
                      <Submit className="ib danger" aria-label={`Hapus berkas: ${f.name}`} title="Hapus berkas" confirmText={`Hapus berkas "${f.name}"? Tindakan ini tidak bisa dibatalkan.`}><Icon name="trash" /></Submit>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {files.count > files.rows.length && <p className="muted">Menampilkan {files.rows.length} berkas terbaru dari {files.count}.</p>}
      </div>}

      {p.agency === "NRT" && (
        <div className="panel" id="konten">
          <div className="ph2">
            <h2>Konten sosial media</h2>
            <Link className="btn ghost small" href={`/projects/${p.id}/konten?m=${thisMonth}`}>Buka alur konten<Icon name="chevron" /></Link>
          </div>
          <p className="muted">Strategi &amp; pilar dari brief, kalender bulanan, paket konten per post, dan approval klien lewat link pratinjau.</p>
          <p className="row">
            {Object.entries(CONTENT_STATUSES).map(([k, v]) => <span key={k} className={`tag st-${k}`}>{v} {contentCounts[k] ?? 0}</span>)}
            <span className="muted">{new Date(`${thisMonth}-01T00:00:00Z`).toLocaleDateString("id-ID", { month: "long", year: "numeric", timeZone: "UTC" })}</span>
          </p>
        </div>
      )}

      <div className="panel" id="laporan">
        <h2>Laporan ke klien</h2>
        <form action={aiDraftReport} className="row">
          <input type="hidden" name="project_id" value={p.id} />
          <input type="month" name="period" defaultValue={thisMonth} required aria-label="Periode laporan" style={{ width: 180 }} />
          <Submit className="ai small" pendingText="AI menyusun laporan"><Icon name="sparkle" />Susun draf laporan</Submit>
        </form>
        <p className="muted">AI hanya memakai tugas dan konten yang tercatat di sini. Angka insight (reach, engagement) harus diisi manual.</p>
        {reports.map((r) => (
          <form key={r.id} action={saveReport} style={{ marginTop: 12 }}>
            <input type="hidden" name="id" value={r.id} />
            <label htmlFor={`rp${r.id}`}>Periode {r.period}</label>
            <textarea id={`rp${r.id}`} name="body" defaultValue={r.body} rows={14} />
            <div className="actions"><Submit className="small ghost" pendingText="Menyimpan">Simpan laporan</Submit></div>
          </form>
        ))}
      </div>

      {canDelete && (
        <details className="disc chev" id="hapus">
          <summary><Icon name="chevron" />Hapus proyek<span className="muted">Permanen, hanya admin</span></summary>
          <form className="disc-b" action={deleteProjectAction}>
            <input type="hidden" name="id" value={p.id} />
            <p>Proyek <b className="num">{p.code}</b> dan semua isinya akan dihapus permanen{toDelete.length > 0 ? <>: {toDelete.map((r) => `${r.n} ${r.label}`).join(", ")}</> : null}. Berkas di penyimpanan ikut dihapus dan semua link klien berhenti berfungsi. Klien dan lead-nya tetap ada.</p>
            <p className="muted">Untuk proyek yang hanya berhenti atau tidak jadi, ubah statusnya ke <b>Batal</b> atau <b>Ditahan</b> saja: datanya tetap tersimpan.</p>
            <label htmlFor="f-del">Ketik <b className="num">{p.code}</b> untuk mengonfirmasi</label>
            <input id="f-del" name="confirm_code" required autoComplete="off" spellCheck={false} placeholder={p.code}
              pattern={`\\s*${p.code}\\s*`} title={`Ketik ${p.code}`} style={{ maxWidth: 260 }} />
            <div className="actions"><Submit className="danger" pendingText="Menghapus"><Icon name="trash" />Hapus proyek permanen</Submit></div>
          </form>
        </details>
      )}
    </>
  );
}

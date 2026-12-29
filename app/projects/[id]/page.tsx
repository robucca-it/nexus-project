import Link from "next/link";
import { notFound } from "next/navigation";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { type Agency, CONTENT_STATUSES, MAX_FILE_BYTES, PROJECT_KINDS, PROJECT_STATUSES, TASK_STATUSES, isKey } from "@/lib/config";
import { listFiles } from "@/lib/files";
import { objectStore } from "@/lib/storage";
import { todayWIB } from "@/lib/util";
import { AgencyTag, Flash, type SearchParams } from "@/lib/ui/Flash";
import { Empty, PageHeader, StatusTag } from "@/lib/ui/Page";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { TaskRow } from "@/lib/ui/TaskRow";
import { featureHref, featuresFor } from "@/lib/features";
import { FileUpload } from "@/lib/ui/FileUpload";
import { AskAssistant } from "@/lib/ui/AskAssistant";
import { deleteFile } from "../../files/actions";
import {
  addTask, deleteProjectAction, deleteTask, saveReport, updateProject, updateTask,
} from "../../actions";
import { deleteSummary, mayDeleteProject } from "@/lib/projectDelete";
import { brandOptionsFor } from "@/lib/brands";
import { setProjectBrandAction } from "../../brands/actions";
import { getT } from "@/lib/i18nServer";
import { posterProps, projectReports } from "@/lib/clientReport";
import { ReportPoster } from "@/lib/ui/ReportPoster";

type Project = {
  id: number; code: string; agency: string; title: string; kind: keyof typeof PROJECT_KINDS; status: string;
  scope: string | null; dp_received: number; revision_limit: number | null; start_date: string | null;
  due_date: string | null; client: string; brand_id: number | null; brand: string | null;
};

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const t = await getT();
  const user = await requireUser();
  const { id } = await params;
  const { buka } = await searchParams; // bagian yang langsung terbuka, dari menu kartu proyek di HP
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
  const reports = projectReports(conn, user, p.id);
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

  const mods = featuresFor(p.agency as Agency).map((f) => ({ href: featureHref(p.id, f, thisMonth), label: t(f.label), icon: f.icon, color: f.color, ai: f.ai }));
  const canDelete = mayDeleteProject(user);
  const toDelete = canDelete ? deleteSummary(conn, p.id) : [];
  const doneCount = tasks.filter((tk) => tk.status === "selesai").length;
  const overdue = !!p.due_date && p.due_date < today && p.status !== "selesai" && p.status !== "batal";

  return (
    <>
      <PageHeader back={{ href: "/projects", label: t("Proyek", "Project") }} title={p.title}
        sub={<><AgencyTag agency={p.agency} /><span>{p.client}</span></>} />
      <Flash searchParams={searchParams} />

      {/* Pintu ke semua fitur proyek ini. Sengaja berupa kartu berketerangan, bukan tombol kecil di kepala halaman: fitur per divisi harus terlihat tanpa dicari. */}
      <nav className="mods" aria-label={t("Fitur proyek", "Project features")}>
        {mods.map((m) => (
          <Link key={m.href} href={m.href} style={{ "--c": m.color } as React.CSSProperties}>
            <Icon name={m.icon} />
            <b>{m.ai && <Icon name="sparkle" />}{m.label}</b>
          </Link>
        ))}
      </nav>

      <div className="panel">
        <dl className="facts">
          <div><dt>Status</dt><dd><StatusTag status={p.status} label={t(isKey(PROJECT_STATUSES, p.status) ? PROJECT_STATUSES[p.status] : p.status)} /></dd></div>
          <div><dt>{t("Uang muka (DP)", "Down payment")}</dt><dd>{p.dp_received ? <span className="tag dot t-green">{t("Diterima", "Received")}</span> : <span className="tag over">{t("Belum diterima", "Not received")}</span>}</dd></div>
          <div><dt>{t("Tenggat", "Due date")}</dt><dd className={overdue ? "overdue" : undefined}>{t.date(p.due_date, true)}{overdue ? t(" · terlambat", " · overdue") : ""}</dd></div>
          <div><dt>{t("Jenis", "Type")}</dt><dd>{t(PROJECT_KINDS[p.kind])}</dd></div>
          <div><dt>{t("Tugas", "Tasks")}</dt><dd className="num">{doneCount}/{tasks.length}{t(" selesai", " completed")}</dd></div>
          <div><dt>{t("Brand", "Brands")}</dt><dd>{p.brand_id && p.brand ? <Link href={`/brands/${p.brand_id}`}>{p.brand}</Link> : <span className="muted">{t("Belum ditentukan", "Not set")}</span>}</dd></div>
        </dl>
      </div>

      <details className="disc chev" id="ubah" open={buka === "ubah"}>
        <summary><Icon name="chevron" />{t("Ubah detail proyek", "Edit project details")}</summary>
        <form className="disc-b" action={updateProject} key={`${p.status}|${p.dp_received}`}>
          <input type="hidden" name="id" value={p.id} />
          <div className="grid3">
            <div><label htmlFor="f-title">{t("Judul", "Title")}</label><input id="f-title" name="title" defaultValue={p.title} /></div>
            <div className="w6"><label htmlFor="f-status">Status</label>
              <select id="f-status" name="status" defaultValue={p.status}>{Object.entries(PROJECT_STATUSES).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></div>
            <div className="w6"><label htmlFor="f-rev">{t("Batas revisi", "Revision limit")}</label><input id="f-rev" type="number" min={0} inputMode="numeric" name="revision_limit" defaultValue={p.revision_limit ?? ""} /></div>
            <div className="w6"><label htmlFor="f-start">{t("Mulai", "Start date")}</label><input id="f-start" type="date" name="start_date" defaultValue={p.start_date ?? ""} /></div>
            <div className="w6"><label htmlFor="f-due">{t("Tenggat", "Due date")}</label><input id="f-due" type="date" name="due_date" defaultValue={p.due_date ?? ""} /></div>
          </div>
          <label htmlFor="f-scope">{t("Lingkup pekerjaan", "Scope of work")}</label><textarea id="f-scope" name="scope" defaultValue={p.scope ?? ""} />
          <div className="actions">
            <label className="check"><input type="checkbox" name="dp_received" defaultChecked={!!p.dp_received} />{t(" Uang muka (DP) sudah diterima", " Down payment received")}</label>
            <label className="check"><input type="checkbox" name="override_dp" />{t(" Lanjutkan tanpa DP (sudah disetujui)", " Proceed without down payment (approved)")}</label>
          </div>
          <div className="actions"><Submit pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit></div>
        </form>
        {/* Form terpisah: brand diperiksa di lib/brands.ts (divisi sama, brand aktif, boleh dilihat). */}
        <form className="disc-b bm-link" action={setProjectBrandAction} key={`brand|${p.brand_id}`}>
          <input type="hidden" name="project_id" value={p.id} />
          <label htmlFor="f-brand" className="sr">{t("Brand", "Brands")}</label>
          <select id="f-brand" name="brand_id" defaultValue={p.brand_id ?? ""}>
            <option value="">{t("Tanpa brand", "No brand")}</option>
            {brandOptions.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            {p.brand_id && !brandOptions.some((b) => b.id === p.brand_id) && <option value={p.brand_id}>{p.brand ?? t("Brand", "Brands")}{t(" (diarsipkan)", " (archived)")}</option>}
          </select>
          <Submit className="small" pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan brand", "Save brand")}</Submit>
        </form>
      </details>

      <div className="panel">
        <div className="ph2">
          <h2>{t("Tugas", "Tasks")}</h2>
          <AskAssistant projectId={p.id} text={t("Uraikan lingkup proyek ini menjadi daftar tugas.", "Break this project's scope down into a task list.")}>{t("Buat tugas dari lingkup", "Create tasks from scope")}</AskAssistant>
        </div>
        {tasks.length === 0 ? <Empty title={t("Belum ada tugas", "No tasks yet")} /> : (
          <>
            <div className="trow head" aria-hidden="true"><span>{t("Tugas", "Task")}</span><span>{t("PIC", "Assignee")}</span><span>{t("Tenggat", "Due date")}</span><span>Status</span><span /><span /></div>
            {tasks.map((tk) => (
              // key: pasang ulang baris setelah disimpan; tanpa ini React me-reset pilihan ke nilai lama sampai halaman dimuat ulang.
              <TaskRow key={`${tk.id}|${tk.status}|${tk.assignee_id}|${tk.due_date}`} done={tk.status === "selesai"} label={t(`Ubah tugas: ${tk.title}`, `Edit task: ${tk.title}`)}
                title={<>{tk.title} {tk.ai_generated ? <span className="tag ai">AI</span> : null}</>}
                meta={<><StatusTag status={tk.status} label={t(isKey(TASK_STATUSES, tk.status) ? TASK_STATUSES[tk.status] : tk.status)} /><span>{users.find((u) => u.id === tk.assignee_id)?.name ?? t("Tanpa PIC", "Unassigned")}</span>
                  {tk.due_date && <span className={`num${tk.due_date < today && tk.status !== "selesai" ? " overdue" : ""}`}>{t.date(tk.due_date)}</span>}</>}>
                <form action={updateTask}>
                  <input type="hidden" name="id" value={tk.id} />
                  <select name="assignee_id" defaultValue={tk.assignee_id ?? ""} aria-label={t(`PIC: ${tk.title}`, `Assignee: ${tk.title}`)}>
                    <option value="">{t("Tanpa PIC", "Unassigned")}</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                  <input type="date" name="due_date" defaultValue={tk.due_date ?? ""} aria-label={t(`Tenggat: ${tk.title}`, `Due date: ${tk.title}`)}
                    className={tk.due_date && tk.due_date < today && tk.status !== "selesai" ? "overdue" : undefined} />
                  <select name="status" defaultValue={tk.status} aria-label={`Status: ${tk.title}`}>
                    {Object.entries(TASK_STATUSES).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}
                  </select>
                  <Submit className="small ghost save" pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan", "Save")}</Submit>
                </form>
                <form action={deleteTask}>
                  <input type="hidden" name="id" value={tk.id} />
                  <Submit className="ib danger del" aria-label={t(`Hapus tugas: ${tk.title}`, `Delete task: ${tk.title}`)} title={t("Hapus tugas", "Delete task")} confirmText={t(`Hapus "${tk.title}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${tk.title}"? This cannot be undone.`)}><Icon name="trash" /></Submit>
                </form>
              </TaskRow>
            ))}
          </>
        )}
        <form action={addTask} className="trow add">
          <input type="hidden" name="project_id" value={p.id} />
          <input name="title" placeholder={t("Tugas baru", "New task")} aria-label={t("Judul tugas baru", "New task title")} required />
          <select name="assignee_id" aria-label={t("PIC tugas baru", "New task assignee")}><option value="">{t("Tanpa PIC", "Unassigned")}</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
          <input type="date" name="due_date" aria-label={t("Tenggat tugas baru", "New task due date")} />
          <Submit className="small" pendingText={t("Menambah…", "Adding…")}><Icon name="plus" />{t("Tambah", "Add")}</Submit>
        </form>
      </div>

      {showFiles && <div className="panel" id="berkas" data-drop={t("Berkas proyek", "Project files")}>
        <div className="ph2">
          <h2>{t("Berkas", "Files")}</h2>
          {files.count > 0 && <span className="muted num">{files.count}{t(" berkas · ", files.count === 1 ? " file · " : " files · ")}{t.bytes(files.bytes)}</span>}
        </div>
        {storageOn
          ? <FileUpload projectId={p.id} maxBytes={MAX_FILE_BYTES} latestId={files.rows[0]?.id ?? 0} />
          : <p className="muted">{isSuperAdmin(user)
            ? t("Penyimpanan belum aktif. Atur S3_* di server (lihat README).", "Storage is not enabled. Set S3_* on the server (see README).")
            : t("Penyimpanan belum aktif. Hubungi admin.", "Storage is not enabled. Contact an admin.")}</p>}
        {files.count === 0 ? (storageOn && <Empty title={t("Belum ada file", "No files yet")} />) : (
          <table className="rt">
            <thead><tr><th>{t("Berkas", "File")}</th><th>{t("Ukuran", "Size")}</th><th>{t("Diunggah oleh", "Uploaded by")}</th><th>{t("Tanggal", "Date")}</th><th><span className="sr">{t("Hapus", "Delete")}</span></th></tr></thead>
            <tbody>
              {files.rows.map((f) => (
                <tr key={f.id}>
                  <td className="pri fname"><a href={`/files/${f.id}`}>{f.name}</a>{f.content_id !== null && <> <span className="tag" title={t("Dilampirkan ke satu konten", "Attached to a content item")}>{t("lampiran konten", "content attachment")}</span></>}{f.board === 1 && <> <span className="tag" title={t("Ditampilkan di moodboard proyek", "Shown on the project moodboard")}>moodboard</span></>}{f.drawing_id !== null && <> <span className="tag" title={t("Versi dari satu gambar kerja", "A version of a drawing")}>{t("gambar kerja", "drawing")}</span></>}{f.pano === 1 && <> <span className="tag" title={t("Panorama dalam tur virtual 360° proyek", "Panorama in the project's 360° virtual tour")}>{t("tur 360°", "360° tour")}</span></>}</td>
                  <td data-l={t("Ukuran", "Size")} className="num">{t.bytes(f.size_bytes)}</td>
                  <td data-l={t("Diunggah oleh", "Uploaded by")}>{f.uploader ?? <span className="muted">-</span>}</td>
                  <td data-l={t("Tanggal", "Date")} className="num">{t.date(f.uploaded_on, true)}</td>
                  <td className="act">
                    <form action={deleteFile}>
                      <input type="hidden" name="id" value={f.id} />
                      <Submit className="ib danger" aria-label={t(`Hapus file: ${f.name}`, `Delete file: ${f.name}`)} title={t("Hapus file", "Delete file")} confirmText={t(`Hapus "${f.name}"? Tindakan ini tidak dapat dibatalkan.`, `Delete "${f.name}"? This cannot be undone.`)}><Icon name="trash" /></Submit>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {files.count > files.rows.length && <p className="muted">{t("Menampilkan ", "Showing ")}{files.rows.length}{t(" berkas terbaru dari ", " most recent files of ")}{files.count}.</p>}
      </div>}

      {p.agency === "NRT" && (
        <div className="panel" id="konten">
          <div className="ph2">
            <h2>{t("Konten media sosial", "Social media content")}</h2>
            <Link className="btn ghost small" href={`/projects/${p.id}/konten?m=${thisMonth}`}>{t("Perencanaan konten", "Content planning")}<Icon name="chevron" /></Link>
          </div>
          <p className="row">
            {Object.entries(CONTENT_STATUSES).map(([k, v]) => <span key={k} className={`tag st-${k}`}>{t(v)} {contentCounts[k] ?? 0}</span>)}
            <span className="muted">{t.month(thisMonth)}</span>
          </p>
        </div>
      )}

      <div className="panel" id="laporan">
        <h2>{t("Laporan klien", "Client reports")}</h2>
        <AskAssistant projectId={p.id} text={t(`Susun draf laporan klien periode ${thisMonth}.`, `Draft the client report for ${thisMonth}.`)}>{t("Buat draf laporan", "Draft report")}</AskAssistant>
        {reports.map((r, n) => (
          <details key={r.id} className="rp-m" open={n === 0}>
            <summary><Icon name="chevron" /><b>{t.month(r.period)}</b></summary>
            <div className="rp-act">
              <a className="btn small" href={`/laporan/${r.id}/pdf?unduh=1`} download><Icon name="download" />{t("Unduh PDF", "Download PDF")}</a>
              <a className="btn ghost small" href={`/laporan/${r.id}/pdf`} target="_blank" rel="noopener">{t("Buka PDF", "Open PDF")}</a>
            </div>
            <ReportPoster key={r.id} {...posterProps(r, t)} />
            <details className="rp-e">
              <summary>{t("Ubah teks laporan", "Edit report text")}</summary>
              <form action={saveReport} key={r.body}>
                <input type="hidden" name="id" value={r.id} />
                <textarea name="body" aria-label={t(`Teks laporan ${t.month(r.period)}`, `Report text for ${t.month(r.period)}`)} defaultValue={r.body} rows={14} />
                <div className="actions"><Submit className="small ghost" pendingText={t("Menyimpan…", "Saving…")}>{t("Simpan laporan", "Save report")}</Submit></div>
              </form>
            </details>
          </details>
        ))}
      </div>

      {canDelete && (
        <details className="disc chev" id="hapus" open={buka === "hapus"}>
          <summary><Icon name="chevron" />{t("Hapus proyek", "Delete project")}<span className="muted">{t("Khusus admin", "Admins only")}</span></summary>
          <form className="disc-b" action={deleteProjectAction}>
            <input type="hidden" name="id" value={p.id} />
            <p>{t("Proyek ", "Project ")}<b>{p.title}</b>{t(" beserta seluruh isinya akan dihapus permanen", " and all of its contents will be permanently deleted")}{toDelete.length > 0 ? <>: {toDelete.map((r) => `${r.n} ${t(r.label)}`).join(", ")}</> : null}{t(", termasuk file dan tautan klien.", ", including files and client links.")}</p>
            <p className="muted">{t("Jika proyek hanya dihentikan, ubah statusnya menjadi ", "If the project is only being stopped, change its status to ")}<b>{t("Batal", "Cancelled")}</b>{t(" atau ", " or ")}<b>{t("Ditahan", "On hold")}</b>{t(" saja.", " instead.")}</p>
            <label htmlFor="f-del">{t("Ketik nama proyek untuk konfirmasi: ", "Type the project name to confirm: ")}<b>{p.title}</b></label>
            <input id="f-del" name="confirm_name" required autoComplete="off" spellCheck={false} style={{ maxWidth: 420 }} />
            <div className="actions"><Submit className="danger" pendingText={t("Menghapus…", "Deleting…")}><Icon name="trash" />{t("Hapus proyek permanen", "Permanently delete project")}</Submit></div>
          </form>
        </details>
      )}
    </>
  );
}

import type { DB } from "@/lib/db";
import type { Agency } from "@/lib/config";
import { MAX_UNIT_PRICE } from "@/lib/budget";
import { MAX_CATEGORY_NAME, PETTY_KINDS, categoryNamer, listCategories, type PettyEntry } from "@/lib/pettyCash";
import { CategoryField } from "@/lib/ui/PettyCategory";
import { getT } from "@/lib/i18nServer";

export type ProjectOpt = { id: number; label: string };

/** Proyek divisi ini untuk pilihan "Proyek" (opsional), terbaru dulu. */
export function projectOptions(conn: DB, agency: Agency | null): (ProjectOpt & { agency: Agency })[] {
  return conn
    .prepare("SELECT p.id, p.agency, p.title || ' · ' || c.name AS label FROM projects p JOIN clients c ON c.id=p.client_id WHERE (? IS NULL OR p.agency=?) ORDER BY p.code DESC LIMIT 300")
    .all(agency, agency) as (ProjectOpt & { agency: Agency })[];
}

/** Isian satu catatan petty cash. Batas di form sama dengan di lib/pettyCash.ts; server tetap memeriksa ulang. */
export async function PettyFields({ conn, e, today, projects, n, editCategories }: { conn: DB; e: PettyEntry | null; today: string; projects: ProjectOpt[]; n: string; editCategories: boolean }) {
  const t = await getT();
  const categories = listCategories(conn);
  const removed = e?.category && !categories.some((c) => c.code === e.category) ? { code: e.category, name: categoryNamer(conn)(e.category) } : null;
  return (
    <>
      <div className="grid3">
        <div className="w6"><label htmlFor={`pk${n}`}>{t("Jenis", "Type")}</label>
          <select id={`pk${n}`} name="kind" defaultValue={e?.kind ?? "keluar"}>{Object.entries(PETTY_KINDS).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></div>
        <div className="w6"><label htmlFor={`pd${n}`}>{t("Tanggal", "Date")}</label><input id={`pd${n}`} type="date" name="date" defaultValue={e?.entry_date ?? today} max={today} required /></div>
        <div><label htmlFor={`pa${n}`}>{t("Nominal (Rp)", "Amount (Rp)")}</label><input id={`pa${n}`} name="amount" type="number" min={1} max={MAX_UNIT_PRICE} step={1} inputMode="numeric" defaultValue={e ? String(e.amount) : ""} required /></div>
        <div><label htmlFor={`pe${n}`}>{t("Keperluan", "Description")}</label><input id={`pe${n}`} name="description" defaultValue={e?.description ?? ""} maxLength={200} required placeholder={t("Parkir survei, bahan bakar, konsumsi rapat", "Site visit parking, fuel, meeting refreshments")} /></div>
        <CategoryField id={`pc${n}`} value={e?.category ?? ""} categories={categories} removed={removed} editable={editCategories} maxLength={MAX_CATEGORY_NAME} />
        <div className="w6"><label htmlFor={`pp${n}`}>{t("Proyek", "Project")}</label>
          <select id={`pp${n}`} name="project_id" defaultValue={e?.project_id ? String(e.project_id) : ""}>
            <option value="">{t("Tanpa proyek", "No project")}</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select></div>
      </div>
      <label htmlFor={`pn${n}`}>{t("Catatan", "Notes")}</label><input id={`pn${n}`} name="note" defaultValue={e?.note ?? ""} maxLength={500} />
    </>
  );
}

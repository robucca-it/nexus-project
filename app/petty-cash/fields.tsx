import type { DB } from "@/lib/db";
import type { Agency } from "@/lib/config";
import { MAX_UNIT_PRICE } from "@/lib/budget";
import { PETTY_CATEGORIES, PETTY_KINDS, type PettyEntry } from "@/lib/pettyCash";

export type ProjectOpt = { id: number; label: string };

/** Proyek divisi ini untuk pilihan "Proyek" (opsional), terbaru dulu. */
export function projectOptions(conn: DB, agency: Agency | null): (ProjectOpt & { agency: Agency })[] {
  return conn
    .prepare("SELECT id, agency, code || ' · ' || title AS label FROM projects WHERE (? IS NULL OR agency=?) ORDER BY code DESC LIMIT 300")
    .all(agency, agency) as (ProjectOpt & { agency: Agency })[];
}

/** Isian satu catatan petty cash. Batas di form sama dengan di lib/pettyCash.ts; server tetap memeriksa ulang. */
export function PettyFields({ e, today, projects, n }: { e: PettyEntry | null; today: string; projects: ProjectOpt[]; n: string }) {
  return (
    <>
      <div className="grid3">
        <div><label htmlFor={`pk${n}`}>Jenis</label>
          <select id={`pk${n}`} name="kind" defaultValue={e?.kind ?? "keluar"}>{Object.entries(PETTY_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div><label htmlFor={`pd${n}`}>Tanggal</label><input id={`pd${n}`} type="date" name="date" defaultValue={e?.entry_date ?? today} max={today} required /></div>
        <div><label htmlFor={`pa${n}`}>Nominal (Rp)</label><input id={`pa${n}`} name="amount" type="number" min={1} max={MAX_UNIT_PRICE} step={1} inputMode="numeric" defaultValue={e ? String(e.amount) : ""} required /></div>
        <div><label htmlFor={`pe${n}`}>Keperluan</label><input id={`pe${n}`} name="description" defaultValue={e?.description ?? ""} maxLength={200} required placeholder="Parkir survei, bensin, konsumsi rapat" /></div>
        <div><label htmlFor={`pc${n}`}>Kategori</label>
          <select id={`pc${n}`} name="category" defaultValue={e?.category ?? ""}>
            <option value="">-</option>{PETTY_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select></div>
        <div><label htmlFor={`pp${n}`}>Proyek</label>
          <select id={`pp${n}`} name="project_id" defaultValue={e?.project_id ? String(e.project_id) : ""}>
            <option value="">Tanpa proyek</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select></div>
      </div>
      <label htmlFor={`pn${n}`}>Catatan</label><input id={`pn${n}`} name="note" defaultValue={e?.note ?? ""} maxLength={500} />
    </>
  );
}

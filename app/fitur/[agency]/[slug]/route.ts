import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { AGENCIES, AGENCY_CODES, isKey } from "@/lib/config";
import { divisionFor, featureHref, findFeature } from "@/lib/features";
import { todayWIB } from "@/lib/util";
import { defaultFeatureProject, ensureGeneralProject } from "@/lib/workspace";
import { m } from "@/lib/i18n";

// Pintu masuk fitur dari sidebar: langsung membuka fiturnya, tanpa memilih proyek dulu.
//   ?p=<id>  proyek dari pemilih di halaman fitur, atau proyek yang sedang dibuka saat menu diklik;
//            proyek divisi lain diabaikan
//   ?p=umum  ruang umum divisi (dibuat bila belum ada)
//   tanpa ?p proyek yang terakhir dipilih di divisi ini, lalu proyek berjalan terbaru,
//            lalu ruang umum bila divisi belum punya proyek
// Pilihan diingat per divisi (cookie) supaya pindah menu tetap di proyek yang sama.
// /fitur/semua/<fitur>: fitur bersama (mis. Generate) di menu admin; dibuka di divisi proyek itu,
// atau divisi terakhir dipakai.
const LAST = "fitur_divisi";

export async function GET(req: Request, ctx: { params: Promise<{ agency: string; slug: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const params = await ctx.params;
  const { slug } = params;
  const jar = await cookies();
  const allowed = AGENCY_CODES.filter((a) => canAccess(user, a));
  const conn = db();
  const p = new URL(req.url).searchParams.get("p");
  const chosen = p && /^\d{1,9}$/.test(p) ? (conn.prepare("SELECT agency FROM projects WHERE id=?").pluck().get(Number(p)) as string | undefined) : undefined;
  const agency = params.agency === "semua" ? divisionFor(slug, allowed, chosen ?? jar.get(LAST)?.value) : params.agency;
  if (!isKey(AGENCIES, agency) || !canAccess(user, agency)) return new Response(m("Tidak ditemukan", "Not found"), { status: 404 });
  const f = findFeature(agency, slug);
  if (!f) return new Response(m("Tidak ditemukan", "Not found"), { status: 404 });
  const cookie = `fitur_${agency}`;
  const inAgency = (v: string | null | undefined) =>
    typeof v === "string" && /^\d{1,9}$/.test(v) && conn.prepare("SELECT 1 FROM projects WHERE id=? AND agency=?").get(Number(v), agency) ? Number(v) : null;
  const projectId = p === "umum" ? ensureGeneralProject(conn, agency, user.id) : inAgency(p) ?? inAgency(jar.get(cookie)?.value) ?? defaultFeatureProject(conn, agency, user.id);
  const opts = { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 } as const;
  if (p === "umum" || inAgency(p)) jar.set(cookie, String(projectId), opts);
  jar.set(LAST, agency, opts);
  redirect(featureHref(projectId, f, todayWIB().slice(0, 7)));
}

import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { db } from "@/lib/db";
import { categoryNamer, divisionNamer, isMonth, listDivisions, listPetty, pettyCsv } from "@/lib/pettyCash";
import { todayWIB } from "@/lib/util";

// Unduh catatan petty cash satu bulan sebagai CSV (dibuka di Excel / Google Sheets).
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return new NextResponse("Unauthorized", { status: 401 });
  const sp = new URL(req.url).searchParams;
  const scope = scopeOf(user);
  const agencyQ = sp.get("agency");
  const conn = db();
  const agency = scope ?? listDivisions(conn).find((d) => d.code === agencyQ)?.code ?? null;
  const m = sp.get("bulan");
  const month = isMonth(m) ? m : todayWIB().slice(0, 7);
  const csv = pettyCsv(listPetty(conn, agency, month), categoryNamer(conn), divisionNamer(conn));
  const slug = agency && divisionNamer(conn)(agency).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="petty-cash-${agency ? slug || agency : "semua"}-${month}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}

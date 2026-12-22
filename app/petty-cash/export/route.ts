import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { AGENCIES, isKey } from "@/lib/config";
import { db } from "@/lib/db";
import { categoryNamer, isMonth, listPetty, pettyCsv } from "@/lib/pettyCash";
import { todayWIB } from "@/lib/util";

// Unduh catatan petty cash satu bulan sebagai CSV (dibuka di Excel / Google Sheets).
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return new NextResponse("Unauthorized", { status: 401 });
  const sp = new URL(req.url).searchParams;
  const scope = scopeOf(user);
  const agencyQ = sp.get("agency");
  const agency = scope ?? (isKey(AGENCIES, agencyQ) ? agencyQ : null);
  const m = sp.get("bulan");
  const month = isMonth(m) ? m : todayWIB().slice(0, 7);
  const csv = pettyCsv(listPetty(db(), agency, month), categoryNamer(db()));
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="petty-cash-${agency ?? "semua"}-${month}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}

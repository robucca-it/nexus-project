"use client";

import { useState } from "react";
import { useT } from "./Lang";

/** Agency dan brand untuk proyek baru. Pilihan brand mengikuti agency, karena keduanya harus satu divisi. */
export function AgencyBrandFields({ agencies, brands }: { agencies: [key: string, label: string][]; brands: { id: number; name: string; agency: string }[] }) {
  const t = useT();
  const [agency, setAgency] = useState(agencies[0]?.[0] ?? "");
  return (
    <>
      <div className="w6"><label htmlFor="pa">{t("Divisi", "Division")}</label>
        <select id="pa" name="agency" required value={agency} onChange={(e) => setAgency(e.target.value)}>{agencies.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      <div className="w6"><label htmlFor="pb">{t("Brand", "Brands")}</label>
        <select id="pb" name="brand_id" key={agency} defaultValue="">
          <option value="">{t("Tanpa brand", "No brand")}</option>
          {brands.filter((b) => b.agency === agency).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select></div>
    </>
  );
}

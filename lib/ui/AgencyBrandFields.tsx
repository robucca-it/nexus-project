"use client";

import { useState } from "react";

/** Agency dan brand untuk proyek baru. Pilihan brand mengikuti agency, karena keduanya harus satu divisi. */
export function AgencyBrandFields({ agencies, brands }: { agencies: [key: string, label: string][]; brands: { id: number; name: string; agency: string }[] }) {
  const [agency, setAgency] = useState(agencies[0]?.[0] ?? "");
  return (
    <>
      <div><label htmlFor="pa">Agency</label>
        <select id="pa" name="agency" required value={agency} onChange={(e) => setAgency(e.target.value)}>{agencies.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      <div><label htmlFor="pb">Brand</label>
        <select id="pb" name="brand_id" key={agency} defaultValue="">
          <option value="">Tanpa brand</option>
          {brands.filter((b) => b.agency === agency).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select></div>
    </>
  );
}

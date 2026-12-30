"use client";

import { useState } from "react";
import { useT } from "./Lang";

type Brand = { id: number; name: string; agency: string };
type Client = { name: string; brands: { id: number; agency: string }[] };

/**
 * Divisi, klien, dan brand untuk proyek baru; children = isian di antara divisi dan klien. Brand mengikuti
 * klien (brandForClient di lib/brands.ts), jadi hanya perlu dipilih bila klien itu punya beberapa brand.
 */
export function ClientBrandFields({ agencies, brands, clients, children }: { agencies: [key: string, label: string][]; brands: Brand[]; clients: Client[]; children: React.ReactNode }) {
  const t = useT();
  const [agency, setAgency] = useState(agencies[0]?.[0] ?? "");
  const [client, setClient] = useState("");
  const name = client.trim();
  const own = (clients.find((c) => c.name.toLowerCase() === name.toLowerCase())?.brands ?? []).filter((b) => b.agency === agency).map((b) => b.id);
  const options = brands.filter((b) => b.agency === agency);
  const auto = options.find((b) => b.id === own[0])?.name ?? name;
  const many = own.length > 1;
  return (
    <>
      <div className="w6"><label htmlFor="pa">{t("Divisi", "Division")}</label>
        <select id="pa" name="agency" required value={agency} onChange={(e) => setAgency(e.target.value)}>{agencies.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      {children}
      {/* data-saved: isian ini diatur React, jadi nilai bawaannya disebut untuk RouteDialog. */}
      <div className="w6"><label htmlFor="pc">{t("Klien", "Client")}</label>
        <input id="pc" name="client_name" list="pc-l" required maxLength={200} autoComplete="off" value={client} data-saved="" onChange={(e) => setClient(e.target.value)} />
        <datalist id="pc-l">{clients.map((c) => <option key={c.name} value={c.name} />)}</datalist></div>
      <div className="w6"><label htmlFor="pb">Brand</label>
        <select id="pb" name="brand_id" key={`${agency}|${many ? own.join() : ""}`} defaultValue="" required={many}>
          {many
            ? <option value="" disabled>{t("Pilih brand", "Select a brand")}</option>
            : <option value="">{auto ? t(`Otomatis: ${auto}`, `Automatic: ${auto}`) : t("Otomatis sesuai klien", "Automatic, based on client")}</option>}
          {options.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          <option value="none">{t("Tanpa brand", "No brand")}</option>
        </select></div>
    </>
  );
}

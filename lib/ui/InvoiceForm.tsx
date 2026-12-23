"use client";

import { useState } from "react";
import { Icon } from "./Icon";
import { Submit } from "./Submit";
import { useT } from "./Lang";

// Form invoice: baris tagihan bisa ditambah/dihapus, total dihitung langsung di browser hanya
// untuk pratinjau. Angka yang disimpan dan dicetak dihitung ulang di server (lib/invoices.ts).

export type FormRow = { d: string; u: string; q: string; p: string };
export type FormProject = { id: number; label: string; client: string };
export type FormProfile = { id: number; label: string };
export type FormValues = {
  seq: string; project_id: string; profile_id: string; billed_to: string; subject: string; issue_date: string; due_date: string;
  note: string; discount: string; tax: string; paid: string; rows: FormRow[];
};

const EMPTY_ROW: FormRow = { d: "", u: "", q: "1", p: "" };
const int = (s: string) => (/^\d{1,11}$/.test(s.trim()) ? Number(s.trim()) : 0);
const num = (s: string) => { const n = Number(s.trim().replace(",", ".")); return Number.isFinite(n) && n > 0 ? n : 0; };
const rp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;

export function InvoiceForm({ action, hidden, values, projects, profiles, submitText }: {
  action: (fd: FormData) => void | Promise<void>;
  hidden: Record<string, string>;
  values: FormValues;
  projects: FormProject[];
  profiles: FormProfile[];
  submitText: string;
}) {
  const t = useT();
  const [rows, setRows] = useState<FormRow[]>(values.rows.length ? values.rows : [EMPTY_ROW]);
  const [billed, setBilled] = useState(values.billed_to);
  const [money, setMoney] = useState({ discount: values.discount, tax: values.tax, paid: values.paid });

  const set = (n: number, k: keyof FormRow, v: string) => setRows((r) => r.map((x, i) => (i === n ? { ...x, [k]: v } : x)));
  const subtotal = rows.reduce((s, r) => s + Math.round(num(r.q) * int(r.p)), 0);
  const taxable = Math.max(0, subtotal - int(money.discount));
  const total = taxable + Math.round(taxable * num(money.tax) / 100);
  const due = total - int(money.paid);

  return (
    <form action={action} className="invf">
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className="panel">
        <div className="grid3">
          <div>
            <label htmlFor="if-proj">{t("Proyek", "Project")}</label>
            <select id="if-proj" name="project_id" defaultValue={values.project_id} onChange={(e) => {
              const p = projects.find((x) => String(x.id) === e.target.value);
              if (p && !billed.trim()) setBilled(p.client);
            }}>
              <option value="">{t("Tanpa proyek", "No project")}</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
          <div><label htmlFor="if-to">{t("Ditagihkan kepada", "Billed to")}</label><input id="if-to" name="billed_to" required maxLength={200} value={billed} onChange={(e) => setBilled(e.target.value)} /></div>
          <div className="w8"><label htmlFor="if-sub">{t("Perihal", "Subject")}</label><input id="if-sub" name="subject" maxLength={200} defaultValue={values.subject} /></div>
          <div className="w4"><label htmlFor="if-seq">{t("Nomor", "Number")}</label><input id="if-seq" name="seq" inputMode="numeric" pattern="\d{1,4}" defaultValue={values.seq} /></div>
          <div className="w6"><label htmlFor="if-date">{t("Tanggal invoice", "Invoice date")}</label><input id="if-date" type="date" name="issue_date" required defaultValue={values.issue_date} /></div>
          <div className="w6"><label htmlFor="if-due">{t("Jatuh tempo", "Due date")}</label><input id="if-due" type="date" name="due_date" defaultValue={values.due_date} /></div>
        </div>
        {profiles.length > 1 && (
          <div>
            <label htmlFor="if-prof">{t("Rekening & kontak", "Bank & contact details")}</label>
            <select id="if-prof" name="profile_id" defaultValue={values.profile_id}>
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
        )}
      </div>

      <div className="panel">
        <h2>{t("Tagihan", "Billing items")}</h2>
        <div className="invf-rows">
          <div className="invf-h" aria-hidden="true"><span>{t("Uraian", "Description")}</span><span>{t("Jumlah", "Quantity")}</span><span>{t("Satuan", "Unit")}</span><span>{t("Harga satuan", "Unit price")}</span><span className="r">Total</span><span /></div>
          {rows.map((r, n) => (
            <div className="invf-r" key={n}>
              <input name="d" aria-label={t(`Uraian baris ${n + 1}`, `Line ${n + 1} description`)} placeholder={t("Uraian", "Description")} maxLength={300} value={r.d} onChange={(e) => set(n, "d", e.target.value)} />
              <input name="q" aria-label={t(`Jumlah baris ${n + 1}`, `Line ${n + 1} quantity`)} placeholder={t("Jumlah", "Quantity")} inputMode="decimal" value={r.q} onChange={(e) => set(n, "q", e.target.value)} />
              <input name="u" aria-label={t(`Satuan baris ${n + 1}`, `Line ${n + 1} unit`)} placeholder="Lot" maxLength={30} value={r.u} onChange={(e) => set(n, "u", e.target.value)} />
              <input name="p" aria-label={t(`Harga satuan baris ${n + 1}`, `Line ${n + 1} unit price`)} placeholder={t("Harga (Rp)", "Price (Rp)")} inputMode="numeric" value={r.p} onChange={(e) => set(n, "p", e.target.value)} />
              <span className="r num invf-tot">{rp(num(r.q) * int(r.p))}</span>
              <button type="button" className="ib" aria-label={t(`Hapus baris ${n + 1}`, `Delete line ${n + 1}`)} title={t("Hapus baris", "Delete line")} disabled={rows.length === 1}
                onClick={() => setRows((x) => x.filter((_, i) => i !== n))}><Icon name="trash" /></button>
            </div>
          ))}
        </div>
        <button type="button" className="ghost small" onClick={() => setRows((r) => [...r, { ...EMPTY_ROW }])} disabled={rows.length >= 100}><Icon name="plus" />{t("Tambah baris", "Add line")}</button>

        <div className="invf-sum">
          <div className="grid3">
            <div className="w8"><label htmlFor="if-disc">{t("Diskon (Rp)", "Discount (Rp)")}</label><input id="if-disc" name="discount" inputMode="numeric" value={money.discount} onChange={(e) => setMoney({ ...money, discount: e.target.value })} /></div>
            <div className="w4"><label htmlFor="if-tax">{t("Pajak (%)", "Tax (%)")}</label><input id="if-tax" name="tax" inputMode="decimal" placeholder="0" value={money.tax} onChange={(e) => setMoney({ ...money, tax: e.target.value })} /></div>
            <div><label htmlFor="if-paid">{t("Sudah dibayar / DP (Rp)", "Paid / down payment (Rp)")}</label><input id="if-paid" name="paid" inputMode="numeric" value={money.paid} onChange={(e) => setMoney({ ...money, paid: e.target.value })} /></div>
          </div>
          <dl className="invf-dl">
            <div><dt>Subtotal</dt><dd className="num">{rp(subtotal)}</dd></div>
            <div><dt>Total</dt><dd className="num">{rp(total)}</dd></div>
            <div className="due"><dt>{t("Sisa tagihan", "Balance due")}</dt><dd className="num">{rp(due)}</dd></div>
          </dl>
        </div>
        <label htmlFor="if-note">{t("Catatan", "Notes")}</label>
        <textarea id="if-note" name="note" maxLength={1000} defaultValue={values.note} />
        <div className="actions"><Submit pendingText={t("Menyimpan…", "Saving…")}>{submitText}</Submit></div>
      </div>
    </form>
  );
}

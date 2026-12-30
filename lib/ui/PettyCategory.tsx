"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { savePettyCategory, savePettyDivision, type NameChange, type NameSaved } from "@/app/petty-cash/actions";
import type { PettyCategory, PettyDivision } from "../pettyCash";
import { OFFLINE } from "./uploadClient";
import { Icon } from "./Icon";
import { useT } from "./Lang";
import { Toast } from "./Toast";

// Pilihan di form kas kecil yang daftarnya bisa dikelola di tempat (kategori, divisi): tombol Kelola membuka
// dialog untuk menambah, mengganti nama, dan menghapus.

type Item = { code: string; name: string; fixed?: boolean };
type Texts = { title: string; manage: string; placeholder: string; newName: string; confirmDelete: (name: string) => string };

/** Kolom Kategori. Kelola untuk admin. */
export function CategoryField({ id, value, categories, removed, editable, maxLength }: {
  id: string; value: string; categories: PettyCategory[];
  /** Kategori transaksi ini yang sudah dihapus dari pilihan; tetap bisa dipertahankan. */
  removed: PettyCategory | null;
  editable: boolean; maxLength: number;
}) {
  const t = useT();
  return (
    <ManagedSelect id={id} name="category" label={t("Kategori", "Category")} value={value} items={categories} editable={editable} maxLength={maxLength} save={savePettyCategory} className="w6"
      before={<option value="">-</option>}
      after={removed && <option value={removed.code}>{t(`${t(removed.name)} (dihapus)`, `${t(removed.name)} (deleted)`)}</option>}
      texts={{
        title: t("Kategori kas kecil", "Petty cash categories"), manage: t("Kelola kategori", "Manage categories"),
        placeholder: t("Kategori baru", "New category"), newName: t("Nama kategori baru", "New category name"),
        confirmDelete: (n) => t(`Hapus kategori "${n}" dari pilihan? Transaksi lama tetap memakainya.`, `Delete category "${n}" from the list? Existing transactions keep it.`),
      }} />
  );
}

/** Kolom Divisi. Kelola untuk super admin; divisi aplikasi (fixed) tampil tanpa tombol ubah dan hapus. */
export function DivisionField({ id, value, divisions, editable, maxLength }: { id: string; value: string; divisions: PettyDivision[]; editable: boolean; maxLength: number }) {
  const t = useT();
  return (
    <ManagedSelect id={id} name="agency" label={t("Divisi", "Division")} value={value} items={divisions} editable={editable} maxLength={maxLength} save={savePettyDivision}
      texts={{
        title: t("Divisi kas kecil", "Petty cash divisions"), manage: t("Kelola divisi", "Manage divisions"),
        placeholder: t("Divisi baru", "New division"), newName: t("Nama divisi baru", "New division name"),
        confirmDelete: (n) => t(`Hapus divisi "${n}"?`, `Delete division "${n}"?`),
      }} />
  );
}

function ManagedSelect({ id, name, label, value, items, editable, maxLength, save, texts, before, after, className }: {
  id: string; name: string; label: string; value: string; items: Item[]; editable: boolean; maxLength: number;
  save: (change: NameChange) => Promise<NameSaved>; texts: Texts; before?: React.ReactNode; after?: React.ReactNode; className?: string;
}) {
  const t = useT();
  const select = useRef<HTMLSelectElement>(null);
  const [open, setOpen] = useState(false);
  // Yang baru ditambah langsung terpilih, sekali, begitu pilihannya datang dari server
  // (bisa sebelum atau sesudah jawaban action diterima).
  const added = useRef<string | null>(null);
  function pickAdded() {
    const s = select.current;
    if (!s || !added.current || !Array.from(s.options).some((o) => o.value === added.current)) return;
    s.value = added.current;
    added.current = null;
  }
  useEffect(pickAdded, [items]);
  return (
    <div className={className ? `pcat ${className}` : "pcat"}>
      <label htmlFor={id}>{label}</label>
      {editable && <button type="button" className="pcat-b" aria-haspopup="dialog" aria-label={texts.manage} onClick={() => setOpen(true)}>{t("Kelola", "Manage")}</button>}
      <select ref={select} id={id} name={name} defaultValue={value}>
        {before}
        {items.map((c) => <option key={c.code} value={c.code}>{t(c.name)}</option>)}
        {after}
      </select>
      {/* Di luar form transaksi: form di dalam form tidak sah, dan Enter di sini tidak boleh menyimpan transaksinya. */}
      {open && createPortal(<Manager items={items} maxLength={maxLength} save={save} texts={texts} onAdded={(code) => { added.current = code; pickAdded(); }} onClose={() => setOpen(false)} />, document.body)}
    </div>
  );
}

function Manager({ items, maxLength, save, texts, onAdded, onClose }: { items: Item[]; maxLength: number; save: (change: NameChange) => Promise<NameSaved>; texts: Texts; onAdded: (code: string) => void; onClose: () => void }) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  useEffect(() => dialog.current?.showModal(), []);

  function run(change: NameChange, done: (code: string) => void) {
    setError(null);
    start(async () => {
      try {
        const r = await save(change);
        if (r.ok) done(r.code);
        else setError(r.error);
      } catch {
        setError(OFFLINE);
      }
    });
  }
  // stopPropagation: event React dari portal ikut naik ke form transaksi.
  const onSubmit = (go: (name: string, form: HTMLFormElement) => void) => (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const form = e.currentTarget;
    const name = String(new FormData(form).get("name") ?? "").trim();
    if (name && !busy) go(name, form);
  };

  return (
    <dialog ref={dialog} className="pcat-d" aria-labelledby="pcat-h" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
      <div className="pcat-in" aria-busy={busy || undefined}>
        <div className="pcat-h">
          <h2 id="pcat-h">{texts.title}</h2>
          <button type="button" className="ib" aria-label={t("Tutup", "Close")} title={t("Tutup", "Close")} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
        </div>
        {error && <Toast onClose={() => setError(null)}>{t(error)}</Toast>}
        <ul>
          {items.map((c) => (
            <li key={c.code}>
              {editing === c.code ? (
                <form onSubmit={onSubmit((name) => (name === t(c.name) ? setEditing(null) : run({ op: "rename", code: c.code, name }, () => setEditing(null))))}
                  onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setEditing(null); setError(null); } }}>
                  <input name="name" defaultValue={t(c.name)} maxLength={maxLength} required autoFocus aria-label={t(`Nama baru untuk ${t(c.name)}`, `New name for ${t(c.name)}`)} />
                  <button className="small" disabled={busy}>{t("Simpan", "Save")}</button>
                  <button type="button" className="ghost small" disabled={busy} onClick={() => { setEditing(null); setError(null); }}>{t("Batal", "Cancel")}</button>
                </form>
              ) : (
                <>
                  <span>{t(c.name)}</span>
                  {!c.fixed && <>
                    <button type="button" className="ib" disabled={busy} aria-label={t(`Ubah ${t(c.name)}`, `Edit ${t(c.name)}`)} title={t("Ubah", "Edit")} onClick={() => { setEditing(c.code); setError(null); }}><Icon name="edit" /></button>
                    <button type="button" className="ib danger" disabled={busy} aria-label={t(`Hapus ${t(c.name)}`, `Delete ${t(c.name)}`)} title={t("Hapus", "Delete")}
                      onClick={() => {
                        if (window.confirm(texts.confirmDelete(t(c.name)))) run({ op: "delete", code: c.code }, () => {});
                      }}><Icon name="trash" /></button>
                  </>}
                </>
              )}
            </li>
          ))}
        </ul>
        <form className="pcat-add" onSubmit={onSubmit((name, form) => run({ op: "add", name }, (code) => { form.reset(); onAdded(code); }))}>
          <input name="name" maxLength={maxLength} required placeholder={texts.placeholder} aria-label={texts.newName} />
          <button className="small" disabled={busy}>{t("Tambah", "Add")}</button>
        </form>
      </div>
    </dialog>
  );
}

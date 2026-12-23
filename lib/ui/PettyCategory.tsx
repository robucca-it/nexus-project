"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { savePettyCategory, type CategoryChange } from "@/app/petty-cash/actions";
import type { PettyCategory } from "../pettyCash";
import { OFFLINE } from "./uploadClient";
import { Icon } from "./Icon";
import { useT } from "./Lang";

/** Kolom Kategori di form kas kecil. Admin mendapat tombol Kelola untuk menambah, mengganti nama, dan menghapus. */
export function CategoryField({ id, value, categories, removed, editable, maxLength }: {
  id: string; value: string; categories: PettyCategory[];
  /** Kategori transaksi ini yang sudah dihapus dari pilihan; tetap bisa dipertahankan. */
  removed: PettyCategory | null;
  editable: boolean; maxLength: number;
}) {
  const t = useT();
  const select = useRef<HTMLSelectElement>(null);
  const [open, setOpen] = useState(false);
  // Kategori yang baru ditambah langsung terpilih, sekali, begitu pilihannya datang dari server
  // (bisa sebelum atau sesudah jawaban action diterima).
  const added = useRef<string | null>(null);
  function pickAdded() {
    const s = select.current;
    if (!s || !added.current || !Array.from(s.options).some((o) => o.value === added.current)) return;
    s.value = added.current;
    added.current = null;
  }
  useEffect(pickAdded, [categories]);
  return (
    <div className="pcat w6">
      <label htmlFor={id}>{t("Kategori", "Category")}</label>
      {editable && <button type="button" className="pcat-b" aria-haspopup="dialog" aria-label={t("Kelola kategori", "Manage categories")} onClick={() => setOpen(true)}>{t("Kelola", "Manage")}</button>}
      <select ref={select} id={id} name="category" defaultValue={value}>
        <option value="">-</option>
        {categories.map((c) => <option key={c.code} value={c.code}>{t(c.name)}</option>)}
        {removed && <option value={removed.code}>{t(`${t(removed.name)} (dihapus)`, `${t(removed.name)} (deleted)`)}</option>}
      </select>
      {/* Di luar form transaksi: form di dalam form tidak sah, dan Enter di sini tidak boleh menyimpan transaksinya. */}
      {open && createPortal(<Manager categories={categories} maxLength={maxLength} onAdded={(code) => { added.current = code; pickAdded(); }} onClose={() => setOpen(false)} />, document.body)}
    </div>
  );
}

function Manager({ categories, maxLength, onAdded, onClose }: { categories: PettyCategory[]; maxLength: number; onAdded: (code: string) => void; onClose: () => void }) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  useEffect(() => dialog.current?.showModal(), []);

  function run(change: CategoryChange, done: (code: string) => void) {
    setError(null);
    start(async () => {
      try {
        const r = await savePettyCategory(change);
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
          <h2 id="pcat-h">{t("Kategori kas kecil", "Petty cash categories")}</h2>
          <button type="button" className="ib" aria-label={t("Tutup", "Close")} title={t("Tutup", "Close")} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
        </div>
        {error && <div className="alert err" role="alert">{t(error)}</div>}
        <ul>
          {categories.map((c) => (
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
                  <button type="button" className="ib" disabled={busy} aria-label={t(`Ubah ${t(c.name)}`, `Edit ${t(c.name)}`)} title={t("Ubah", "Edit")} onClick={() => { setEditing(c.code); setError(null); }}><Icon name="edit" /></button>
                  <button type="button" className="ib danger" disabled={busy} aria-label={t(`Hapus ${t(c.name)}`, `Delete ${t(c.name)}`)} title={t("Hapus", "Delete")}
                    onClick={() => {
                      if (window.confirm(t(`Hapus kategori "${t(c.name)}" dari pilihan? Transaksi lama tetap memakainya.`, `Delete category "${t(c.name)}" from the list? Existing transactions keep it.`))) run({ op: "delete", code: c.code }, () => {});
                    }}><Icon name="trash" /></button>
                </>
              )}
            </li>
          ))}
        </ul>
        <form className="pcat-add" onSubmit={onSubmit((name, form) => run({ op: "add", name }, (code) => { form.reset(); onAdded(code); }))}>
          <input name="name" maxLength={maxLength} required placeholder={t("Kategori baru", "New category")} aria-label={t("Nama kategori baru", "New category name")} />
          <button className="small" disabled={busy}>{t("Tambah", "Add")}</button>
        </form>
      </div>
    </dialog>
  );
}

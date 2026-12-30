"use client";

import { useEffect, useState } from "react";
import { routeDrop } from "./dropRules";
import { Icon } from "./Icon";
import { useT } from "./Lang";

/** Naik ke lapisan teratas supaya tampil di atas <dialog> yang sedang terbuka. */
const onTop = (el: HTMLElement | null) => { if (el?.isConnected && !el.matches(":popover-open")) el.showPopover?.(); };

type Zone = { label: string; top: number; left: number; width: number; height: number };

const inputsOf = (el: Element) => [...el.querySelectorAll<HTMLInputElement>("input[type=file]:enabled:not([webkitdirectory])")];
/** Input folder di area itu, bila ada: folder yang dilepas dibuka, isinya diserahkan ke input ini. */
const folderInput = (el: Element) => el.querySelector<HTMLInputElement>("input[webkitdirectory]:enabled");
/** Lebih dari ini pasti bukan folder dokumen; berhenti supaya halaman tidak macet. */
const MAX_DROPPED = 2000;

async function filesIn(entries: FileSystemEntry[]): Promise<File[]> {
  const out: File[] = [], queue = [...entries];
  for (let e = queue.shift(); e && out.length < MAX_DROPPED; e = queue.shift()) {
    const entry = e;
    if (entry.isFile) out.push(await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail)));
    else {
      // Satu panggilan hanya memberi paling banyak 100 isi; kosong = habis.
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const some = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
        if (!some.length) break;
        queue.push(...some);
      }
    }
  }
  return out;
}

function hand(input: HTMLInputElement, files: File[]) {
  const data = new DataTransfer();
  for (const f of files) data.items.add(f);
  input.files = data.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}
const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;

/** Area tujuan: `data-drop` terdekat dari kursor, atau satu-satunya area di halaman bila kursor di luar area. */
function zoneAt(target: EventTarget | null): HTMLElement | null {
  const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  // Dialog yang terbuka di atas area bukan bagian dari area itu.
  const near = el?.closest<HTMLElement>("[data-drop], dialog");
  if (near) return near.matches("[data-drop]") && inputsOf(near).length > 0 ? near : null;
  if (!el?.closest("main")) return null;
  const all = [...document.querySelectorAll<HTMLElement>("main [data-drop]")].filter((z) => inputsOf(z).length > 0);
  return all.length === 1 ? all[0] : null;
}

function place(zone: HTMLElement): Zone {
  // Area di luar layar (halaman panjang): tandai seluruh isi halaman supaya tujuannya tetap terbaca.
  let r = zone.getBoundingClientRect();
  if (r.bottom < 60 || r.top > innerHeight - 60) r = (zone.closest("main") ?? zone).getBoundingClientRect();
  const top = Math.max(r.top, 0), left = Math.max(r.left, 0);
  return { label: zone.dataset.drop ?? "", top, left, width: Math.min(r.right, innerWidth) - left, height: Math.min(r.bottom, innerHeight) - top };
}

/**
 * Drag and drop untuk semua tempat unggah. Elemen dengan `data-drop="<nama tujuan>"` yang memuat <input type="file"> aktif
 * otomatis menerima file: file dimasukkan ke input itu, jadi pemeriksaan dan unggahannya sama dengan tombol pilih file.
 * Dipasang sekali di layout. File yang jatuh di luar area diabaikan (bawaan browser: halaman tertutup dan file terbuka).
 */
export function DropFiles() {
  const t = useT();
  const [zone, setZone] = useState<Zone | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(null), 6000);
    return () => clearTimeout(timer);
  }, [note]);

  useEffect(() => {
    let internal = false; // gambar milik halaman ini yang diseret, bukan file dari luar
    let timer: ReturnType<typeof setTimeout>;
    const clear = () => { clearTimeout(timer); setZone(null); };
    const start = () => { internal = true; };
    const end = () => { internal = false; clear(); };
    // dragend tidak terkirim bila elemen yang diseret sudah hilang dari halaman; kursor yang bergerak biasa = seretan selesai.
    const idle = () => { internal = false; };
    const over = (e: DragEvent) => {
      if (internal || !hasFiles(e)) return;
      e.preventDefault();
      const z = zoneAt(e.target);
      e.dataTransfer!.dropEffect = z ? "copy" : "none";
      clearTimeout(timer);
      if (!z) return setZone(null);
      const next = place(z);
      setZone((cur) => (cur && (Object.keys(next) as (keyof Zone)[]).every((k) => cur[k] === next[k]) ? cur : next));
      // dragleave tidak bisa diandalkan saat kursor keluar jendela (Safari); dragover berhenti = seretan pergi.
      timer = setTimeout(() => setZone(null), 600);
    };
    const drop = (e: DragEvent) => {
      if (internal || !hasFiles(e)) return;
      e.preventDefault();
      clear();
      const z = zoneAt(e.target);
      if (!z) return;
      // Folder ikut muncul di `files` sebagai file kosong; urutannya sama dengan `items`.
      const entries = [...e.dataTransfer!.items].filter((i) => i.kind === "file").map((i) => i.webkitGetAsEntry?.() ?? null);
      const isDir = entries.map((x) => x?.isDirectory ?? false);
      const into = isDir.includes(true) ? folderInput(z) : null;
      if (into) {
        filesIn(entries.filter((x) => x !== null)).then((fs) => hand(into, fs), () => setNote(t("Folder tidak dapat dibaca.", "The folder could not be read.")));
        return;
      }
      const files = [...e.dataTransfer!.files].filter((_, n) => !isDir[n]);
      const list = (xs: File[]) => xs.slice(0, 3).map((f) => f.name).join(", ") + (xs.length > 3 ? t(` dan ${xs.length - 3} lainnya`, ` and ${xs.length - 3} more`) : "");
      if (files.length === 0) return setNote(isDir.length ? t("Folder tidak dapat ditambahkan. Seret file di dalamnya.", "Folders cannot be added. Drag the files inside instead.") : null);
      const hit = routeDrop(inputsOf(z), files);
      if (!hit) return setNote(t(`Jenis file tidak didukung di sini: ${list(files)}.`, `File type not supported here: ${list(files)}.`));
      setNote(hit.skipped.length ? t(`Tidak ditambahkan: ${list(hit.skipped)}.`, `Not added: ${list(hit.skipped)}.`) : null);
      // Form yang menyimpan file di input-nya sendiri (mis. bukti kas kecil): file yang dilepas menambah, bukan mengganti.
      hand(hit.input, [...(hit.input.multiple ? hit.input.files ?? [] : []), ...hit.files]);
      const fold = hit.input.closest("details");
      if (fold) fold.open = true;
      hit.input.closest("label, form")?.scrollIntoView({ block: "nearest" });
    };
    addEventListener("dragstart", start);
    addEventListener("dragend", end);
    addEventListener("pointermove", idle, { passive: true });
    addEventListener("dragover", over);
    addEventListener("drop", drop);
    return () => {
      clearTimeout(timer);
      removeEventListener("dragstart", start);
      removeEventListener("dragend", end);
      removeEventListener("pointermove", idle);
      removeEventListener("dragover", over);
      removeEventListener("drop", drop);
    };
  }, [t]);

  return (
    <>
      {zone && (
        <div className="dropz" ref={onTop} popover="manual" aria-hidden="true" style={{ top: zone.top, left: zone.left, width: zone.width, height: zone.height }}>
          <span><Icon name="upload" /><b>{t("Lepaskan file di sini", "Drop files here")}</b>{zone.label && <small>{zone.label}</small>}</span>
        </div>
      )}
      <div className="dropn" role="status">{note && <p ref={onTop} popover="manual">{note}<button type="button" className="ib" onClick={() => setNote(null)} aria-label={t("Tutup", "Dismiss")}><Icon name="close" /></button></p>}</div>
    </>
  );
}

"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "./Lang";
import { outsidePreview } from "./previewClick";

/**
 * Bukti kas kecil dibuka sebagai pratinjau; unduhan hanya lewat tombol Unduh. Tampilannya sama dengan
 * lib/ui/ImagePreview.tsx, ditambah PDF. Isinya baru dimuat saat dibuka: satu halaman bisa berisi ratusan bukti.
 */
export function ReceiptPreview({ id, name, mime, className, title, children }: { id: number; name: string; mime: string; className: string; title?: string; children: ReactNode }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`imgp ${className}`} title={title} aria-haspopup="dialog" onClick={() => setOpen(true)}>{children}</button>
      {open && <Preview id={id} name={name} pdf={mime === "application/pdf"} label={t(`Pratinjau ${name}`, `Preview of ${name}`)} onClose={() => setOpen(false)} />}
    </>
  );
}

function Preview({ id, name, pdf, label, onClose }: { id: number; name: string; pdf: boolean; label: string; onClose: () => void }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const src = `/petty-cash/bukti/${id}`;
  // Chrome di Android tidak bisa menampilkan PDF di dalam halaman; tanpa pemeriksaan ini bingkainya kosong.
  const [state, setState] = useState<"loading" | "ok" | "unsupported">(() => (pdf && !navigator.pdfViewerEnabled ? "unsupported" : "loading"));
  useEffect(() => ref.current?.showModal(), []);
  const close = () => ref.current?.close();
  return (
    <dialog ref={ref} className="lb" aria-label={label} onClose={onClose} onClick={(e) => { if (outsidePreview(e)) close(); }}>
      {state === "unsupported" ? (
        <p className="lb-note">{pdf
          ? t("Browser ini tidak dapat menampilkan PDF di dalam halaman. Unduh untuk membukanya.", "This browser cannot display PDFs inside the page. Download the file to open it.")
          : t("Format foto ini tidak dapat ditampilkan di browser ini. Unduh untuk membukanya.", "This photo format cannot be displayed in this browser. Download the file to open it.")}</p>
      ) : (
        <div className="lb-body">
          {state === "loading" && <span className="spin" role="status" aria-label={t("Memuat", "Loading")} />}
          {pdf
            ? <iframe src={`${src}?lihat=1`} title={name} onLoad={() => setState("ok")} />
            // eslint-disable-next-line @next/next/no-img-element -- object storage lewat URL bertanda tangan
            : <img src={src} alt={name} onLoad={() => setState("ok")} onError={() => setState("unsupported")} />}
        </div>
      )}
      <div className="lb-bar">
        <a className="btn small" href={src}>{t("Unduh", "Download")}</a>
        {/* iPhone hanya menampilkan halaman pertama PDF di dalam bingkai; di tab sendiri semua halaman terbuka. */}
        {pdf && state !== "unsupported" && <a className="btn ghost small" href={`${src}?lihat=1`} target="_blank" rel="noopener">{t("Buka di tab baru", "Open in new tab")}</a>}
        <button type="button" className="ghost small" onClick={close}>{t("Tutup", "Close")}</button>
      </div>
    </dialog>
  );
}

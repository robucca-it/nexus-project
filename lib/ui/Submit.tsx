"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";

type Props = React.ButtonHTMLAttributes<HTMLButtonElement> & { pendingText?: string; confirmText?: string };

// Tombol kirim dengan umpan balik: menampilkan status proses pada tombol yang ditekan dan
// mengunci semua tombol form selama server bekerja (mencegah panggilan AI ganda).
// `confirmText` meminta konfirmasi dulu untuk aksi yang tidak bisa dibatalkan.
export function Submit({ pendingText, confirmText, children, onClick, disabled, ...rest }: Props) {
  const { pending } = useFormStatus();
  const [clicked, setClicked] = useState(false);
  // Reset tanda saat proses selesai (pola derived state, tanpa effect).
  const [prev, setPrev] = useState(pending);
  if (prev !== pending) {
    setPrev(pending);
    if (!pending) setClicked(false);
  }
  const busy = pending && clicked;
  return (
    <button
      {...rest}
      disabled={disabled || pending}
      aria-busy={busy || undefined}
      onClick={(e) => {
        if (confirmText && !window.confirm(confirmText)) {
          e.preventDefault();
          return;
        }
        // Hanya tandai jika form memang akan terkirim (lolos validasi bawaan browser).
        const form = e.currentTarget.form;
        if (!form || e.currentTarget.formNoValidate || form.checkValidity()) setClicked(true);
        onClick?.(e);
      }}
    >
      {busy && <span className="spin" aria-hidden="true" />}
      {busy && pendingText ? pendingText : children}
    </button>
  );
}

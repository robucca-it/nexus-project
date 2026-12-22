"use client";

import { createContext, useContext, useMemo } from "react";
import { useRouter } from "next/navigation";
import { DEFAULT_LANG, LANGS, LANG_COOKIE, makeT, type Lang, type T } from "../i18n";

const Ctx = createContext<T>(makeT(DEFAULT_LANG));

export function LangProvider({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  const t = useMemo(() => makeT(lang), [lang]);
  return <Ctx value={t}>{children}</Ctx>;
}

/** t() untuk komponen client. */
export const useT = () => useContext(Ctx);

// Tombol ganti bahasa. Pilihan disimpan di cookie supaya server langsung merender bahasa yang benar.
export function LangToggle() {
  const t = useT();
  const router = useRouter();
  const next: Lang = t.lang === "id" ? "en" : "id";
  const label = t(`Ganti bahasa ke ${LANGS.en}`, `Switch language to ${LANGS.id}`);
  const change = () => {
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${LANG_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    router.refresh();
  };
  return (
    <button type="button" className="ib lang" onClick={change} aria-label={label} title={label}>{t.lang.toUpperCase()}</button>
  );
}

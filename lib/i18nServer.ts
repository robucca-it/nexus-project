import "server-only";
import { cookies } from "next/headers";
import { LANG_COOKIE, makeT, parseLang, type Lang, type T } from "./i18n.ts";

/** Bahasa pilihan di peramban ini (cookie). Berlaku juga di halaman login dan halaman klien. */
export async function getLang(): Promise<Lang> {
  return parseLang((await cookies()).get(LANG_COOKIE)?.value);
}

/** t() untuk komponen server. */
export async function getT(): Promise<T> {
  return makeT(await getLang());
}

/** generateMetadata untuk judul tab dua bahasa: `export const generateMetadata = pageTitle(m("Akun", "Account"))`. */
export const pageTitle = (title: string) => async () => ({ title: `${(await getT())(title)} · Back Office` });

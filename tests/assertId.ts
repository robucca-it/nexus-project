import { strict } from "node:assert";
import { pickDeep } from "../lib/i18n.ts";

/**
 * node:assert/strict yang membaca teks dua bahasa (lib/i18n.ts) pada nilai aktual sebagai teks Indonesia,
 * supaya tes mencocokkan kalimat yang dilihat pengguna, bukan bentuk penyimpanannya.
 */
const id = <V>(v: V): V => pickDeep(v, "id");
const assert: typeof strict = Object.assign(
  ((value: unknown, message?: string | Error) => strict(value, message)) as typeof strict,
  strict,
  {
    equal: (a: unknown, e: unknown, msg?: string | Error) => strict.equal(id(a), e, msg),
    deepEqual: (a: unknown, e: unknown, msg?: string | Error) => strict.deepEqual(id(a), e, msg),
    match: (a: string, re: RegExp, msg?: string | Error) => strict.match(id(a), re, msg),
    doesNotMatch: (a: string, re: RegExp, msg?: string | Error) => strict.doesNotMatch(id(a), re, msg),
  },
);
export default assert;

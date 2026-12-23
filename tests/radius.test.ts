import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const SCALE: Record<string, string> = { none: "0px", xs: "4px", sm: "6px", md: "8px", lg: "12px", xl: "16px", "2xl": "20px", "3xl": "24px", full: "9999px" };
const TOKEN = `var\\(--radius-(?:${Object.keys(SCALE).join("|")})\\)`;
/** Satu sudut: token, 0, inherit, sudut dalam max(0px, token - inset), atau min(token, N cqw) untuk isi slide yang diskalakan. */
const CORNER = new RegExp(`${TOKEN}|max\\(0px, ${TOKEN} - \\d+px\\)|min\\(${TOKEN}, [\\d.]+cqw\\)|\\b0\\b|inherit`, "g");
const ok = (value: string) => value.trim() !== "" && value.replace(CORNER, "").trim() === "";

const files = ["app", "lib"].flatMap((dir) =>
  (fs.readdirSync(path.join(root, dir), { recursive: true }) as string[]).filter((f) => /\.(css|tsx?)$/.test(f)).map((f) => path.join(dir, f)));
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

test("radius: skala token didefinisikan sekali di globals.css", () => {
  const found = files.filter((f) => f.endsWith(".css")).flatMap((f) => [...read(f).matchAll(/--radius([\w-]*):\s*([^;}]+)/g)].map((m) => [m[1].slice(1), m[2].trim()]));
  assert.deepEqual(found, Object.entries(SCALE));
});

test("radius: semua komponen memakai token, tanpa angka langsung", () => {
  const bad: string[] = [];
  for (const f of files) {
    const found = f.endsWith(".css")
      ? [...read(f).matchAll(/border(?:-[a-z]+)*-radius:\s*([^;}]+)/g)]
      : [...read(f).matchAll(/border(?:[A-Z][a-z]+)*Radius["']?\s*:\s*["'`]?([^"'`,}]+(?:\([^)]*\)[^"'`,}]*)*)/g)];
    for (const m of found) if (!ok(m[1])) bad.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(bad, []);
});

test("radius: pemeriksa menolak angka langsung", () => {
  for (const v of ["8px", "50%", "99", "var(--radius)", "var(--radius-md) 7px", "max(0px, 20px - 4px)"]) assert.equal(ok(v), false, v);
  for (const v of ["var(--radius-md)", "0 0 var(--radius-lg) 0", "max(0px, var(--radius-xl) - 8px)"]) assert.equal(ok(v), true, v);
});

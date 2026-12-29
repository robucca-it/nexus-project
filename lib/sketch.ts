// Gambar 2D buatan Sora: jawaban soal ukuran, posisi, atau kemiringan yang digambar sesuai skala.
// Modul ini memeriksa isian AI dan menyimpannya; tata letaknya di lib/sketchLayout.ts. Tidak bergantung pada Next.js.
//
// AI hanya mengirim koordinat dan asal tiap angka, tidak pernah SVG. Pagar:
// - Angka ukuran harus sama dengan panjang yang tergambar, jadi label dan gambar tidak bisa berbeda.
// - Kemiringan dihitung kode, bukan AI.
// - Tiap angka menyebut asalnya: data, hitungan, atau dugaan.
// - Gambar mengikuti hak akses percakapannya dan tidak mengubah data lain.
import type { DB } from "./db.ts";
import { getChat } from "./assistant.ts";
import type { Agency } from "./config.ts";
import { pdfText } from "./pdfDocs.ts";
import { hideCodes } from "./projectNames.ts";
import { bounds, drawn, num, sizeText, slopeOf, slopeText, type Fill, type Origin, type Pt, type Side, type SketchEl, type SketchNote, type SketchSpec, type SketchView, type Tone, type Unit } from "./sketchLayout.ts";

export const MAX_SKETCH_PER_TURN = 2;
const MAX_VIEWS = 3, MAX_ELS = 60, MAX_POINTS = 60, MAX_NOTES = 8, MAX_COORD = 1e6;

type SketchUser = { id: number; agency: Agency | "ALL" };
export type SketchChat = { chatId: number; messageId: number };
type Fail = { ok: false; error: string };
const no = (error: string): Fail => ({ ok: false, error });
class Bad extends Error {}
const bad = (msg: string): never => { throw new Bad(msg); };

const obj = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
const pickOf = <T extends string>(v: unknown, all: readonly T[], fallback: T): T => (all.includes(v as T) ? (v as T) : fallback);
const TONES: readonly Tone[] = ["biasa", "redup", "usulan", "masalah"], FILLS: readonly Fill[] = ["padat", "arsir", "kosong"];
const ORIGINS: readonly Origin[] = ["data", "hitungan", "dugaan"], UNITS: readonly Unit[] = ["m", "cm", "mm"];
/** Tulisan yang memuat ukuran, mis. "3,38 m", "20x20", "6 derajat": wajib menyebut asalnya. */
const HAS_SIZE = /\d[.,]\d|\d\s*(?:m|cm|mm|m2|m²|km|kg|ton|%|°|derajat)(?![a-z])|\d\s*[x×:]\s*\d/i;

/** Isian alat buat_gambar -> gambar yang siap ditata. Pesan galat ditujukan untuk AI. */
export function checkSketch(raw: Record<string, unknown>, clean: (s: string) => string = (s) => s): { ok: true; spec: SketchSpec } | Fail {
  const text = (v: unknown, max: number) => pdfText(clean(typeof v === "string" ? v : typeof v === "number" ? String(v) : "")).replace(/\s+/g, " ").trim().slice(0, max);
  const point = (v: unknown, at: string): Pt => {
    if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= MAX_COORD)) bad(`${at} harus [x, y] berupa angka.`);
    return [(v as number[])[0], (v as number[])[1]];
  };
  const points = (v: unknown, min: number, at: string): Pt[] => {
    if (!Array.isArray(v) || v.length < min || v.length > MAX_POINTS) bad(`${at}: isi titik ${min} sampai ${MAX_POINTS} buah.`);
    return (v as unknown[]).map((p, i) => point(p, `${at}: titik ke-${i + 1}`));
  };
  const source = (e: Record<string, unknown>, at: string): { asal: Origin; sumber: string } => {
    const sumber = text(e.sumber, 160);
    if (!ORIGINS.includes(e.asal as Origin) || !sumber) bad(`${at}: isi asal (data, hitungan, atau dugaan) dan sumber singkatnya.`);
    return { asal: e.asal as Origin, sumber };
  };
  const label = (v: unknown, at: string) => {
    const s = text(v, 60);
    if (HAS_SIZE.test(s)) bad(`${at}: label tidak boleh memuat ukuran. Pakai elemen ukuran atau teks supaya asal angkanya tercatat.`);
    return s ? { label: s } : {};
  };

  const element = (v: unknown, unit: Unit, at: string): SketchEl => {
    const e = obj(v);
    const warna = pickOf(e.warna, TONES, "biasa");
    switch (e.jenis) {
      case "garis": return { jenis: "garis", titik: points(e.titik, 2, at), gaya: pickOf(e.gaya, ["tebal", "tipis", "putus"] as const, "tebal"), warna, ...(e.panah === true ? { panah: true } : {}) };
      case "bidang": return { jenis: "bidang", titik: points(e.titik, 3, at), isian: pickOf(e.isian, FILLS, "padat"), warna, ...label(e.label, at) };
      case "lingkaran": {
        if (typeof e.jari !== "number" || !(e.jari > 0 && e.jari <= MAX_COORD)) bad(`${at}: jari harus angka lebih dari 0.`);
        return { jenis: "lingkaran", pusat: point(e.pusat, `${at}: pusat`), jari: e.jari as number, isian: pickOf(e.isian, FILLS, "kosong"), warna, ...label(e.label, at) };
      }
      case "ukuran": {
        const dari = point(e.dari, `${at}: dari`), ke = point(e.ke, `${at}: ke`), nilai = e.nilai;
        const arah = pickOf(e.arah, ["datar", "tegak", "searah"] as const, dari[1] === ke[1] ? "datar" : dari[0] === ke[0] ? "tegak" : "searah");
        if (typeof nilai !== "number" || !(nilai > 0 && nilai <= MAX_COORD)) return bad(`${at}: nilai harus angka lebih dari 0 dalam ${unit}.`);
        const len = drawn(dari, ke, arah);
        // Longgar sebatas pembulatan: 0,5% atau setengah angka terakhir yang lazim ditulis.
        if (Math.abs(len - nilai) > Math.max(nilai * 0.005, { m: 0.006, cm: 0.6, mm: 1 }[unit]))
          bad(`${at}: nilai ${num(nilai, "id", 4)} ${unit} tidak sama dengan panjang yang tergambar (${num(len, "id", 4)} ${unit}, arah ${arah}). Perbaiki koordinat atau nilainya; bila angka di sumber memang bertentangan, gambar satu saja dan jelaskan selisihnya di catatan.`);
        const sides: readonly Side[] = arah === "datar" ? ["atas", "bawah", "dalam"] : arah === "tegak" ? ["kiri", "kanan", "dalam"] : ["dalam"];
        return { jenis: "ukuran", dari, ke, arah, sisi: pickOf(e.sisi, sides, arah === "datar" ? "bawah" : arah === "tegak" ? "kiri" : "dalam"), nilai, ...source(e, at) };
      }
      case "kemiringan": {
        const dari = point(e.dari, `${at}: dari`), ke = point(e.ke, `${at}: ke`);
        if (!slopeOf(dari, ke)) bad(`${at}: garis datar atau tegak tidak punya kemiringan.`);
        return { jenis: "kemiringan", dari, ke };
      }
      case "teks": {
        const teks = text(e.teks, 80);
        if (!teks) bad(`${at}: teks kosong.`);
        const src = e.asal !== undefined || HAS_SIZE.test(teks) ? source(e, `${at} ("${teks}")`) : {};
        return { jenis: "teks", di: point(e.di, `${at}: di`), teks, warna, ...src };
      }
      default: return bad(`${at}: jenis harus garis, bidang, lingkaran, ukuran, kemiringan, atau teks.`);
    }
  };

  try {
    const judul = text(raw.judul, 100);
    if (!judul) return no("Isi judul gambar.");
    const views = Array.isArray(raw.tampak) ? raw.tampak : [];
    if (!views.length || views.length > MAX_VIEWS) return no(`Isi tampak: 1 sampai ${MAX_VIEWS} gambar.`);
    const tampak = views.map((v, n): SketchView => {
      const o = obj(v), nama = text(o.nama, 60) || `Gambar ${n + 1}`, satuan = pickOf(o.satuan, UNITS, "m");
      const list = Array.isArray(o.elemen) ? o.elemen : [];
      if (!list.length || list.length > MAX_ELS) bad(`${nama}: isi elemen 1 sampai ${MAX_ELS} buah.`);
      const elemen = list.map((e, i) => element(e, satuan, `${nama}, elemen ke-${i + 1}`));
      if (!elemen.some((e) => e.jenis === "garis" || e.jenis === "bidang" || e.jenis === "lingkaran")) bad(`${nama}: belum ada bentuk yang digambar.`);
      const b = bounds(elemen);
      if (b.x1 - b.x0 <= 0 && b.y1 - b.y0 <= 0) bad(`${nama}: semua titik berada di satu tempat.`);
      return { nama, satuan, elemen };
    });
    const notes = Array.isArray(raw.catatan) ? raw.catatan : [];
    if (notes.length > MAX_NOTES) return no(`Maksimal ${MAX_NOTES} catatan.`);
    const catatan = notes.map((v, i): SketchNote => {
      const teks = text(obj(v).teks, 240);
      if (!teks) bad(`Catatan ke-${i + 1} kosong.`);
      return { teks, ...source(obj(v), `Catatan ke-${i + 1}`) };
    });
    return { ok: true, spec: { judul, tampak, catatan } };
  } catch (e) {
    if (e instanceof Bad) return no(e.message);
    throw e;
  }
}

/** Ringkasan hitungan aplikasi untuk AI, supaya angka di jawabannya sama dengan di gambar. */
function computed(s: SketchSpec): string {
  const out = s.tampak.flatMap((v) => v.elemen.flatMap((e) => {
    if (e.jenis !== "kemiringan") return [];
    const at = (p: Pt) => `(${num(p[0], "id", 3)}; ${num(p[1], "id", 3)})`;
    return [`${v.nama}, ${at(e.dari)} ke ${at(e.ke)}: ${slopeText(slopeOf(e.dari, e.ke)!, "id")}`];
  }));
  return out.length ? ` Kemiringan hasil hitungan aplikasi, pakai angka ini di jawabanmu: ${out.join(" | ")}.` : "";
}

export function createSketch(conn: DB, u: SketchUser, chat: SketchChat, raw: Record<string, unknown>): { ok: true; id: number; title: string; computed: string } | Fail {
  if ((conn.prepare("SELECT COUNT(*) FROM assistant_sketches WHERE message_id=?").pluck().get(chat.messageId) as number) >= MAX_SKETCH_PER_TURN)
    return no(`Maksimal ${MAX_SKETCH_PER_TURN} gambar per pertanyaan.`);
  const c = checkSketch(raw, (s) => hideCodes(conn, u.agency === "ALL" ? null : u.agency, s));
  if (!c.ok) return c;
  const id = Number(conn.prepare("INSERT INTO assistant_sketches (chat_id, message_id, title, spec, created_by) VALUES (?, ?, ?, ?, ?)")
    .run(chat.chatId, chat.messageId, c.spec.judul, JSON.stringify(c.spec), u.id).lastInsertRowid);
  return { ok: true, id, title: c.spec.judul, computed: computed(c.spec) };
}

export type SketchRow = { id: number; message_id: number; spec: SketchSpec };

/** Gambar di satu percakapan (pemanggil sudah memastikan percakapan boleh dilihat). */
export function chatSketches(conn: DB, chatId: number): SketchRow[] {
  return (conn.prepare("SELECT id, message_id, spec FROM assistant_sketches WHERE chat_id=? ORDER BY id").all(chatId) as { id: number; message_id: number; spec: string }[])
    .map((r) => ({ ...r, spec: JSON.parse(r.spec) as SketchSpec }));
}

/** Satu gambar, atau null bila tidak ada atau percakapannya tidak boleh dilihat (tidak dibedakan). */
export function getSketch(conn: DB, u: SketchUser, id: number): SketchSpec | null {
  const r = conn.prepare("SELECT chat_id, spec FROM assistant_sketches WHERE id=?").get(id) as { chat_id: number; spec: string } | undefined;
  return r && getChat(conn, u, r.chat_id) ? (JSON.parse(r.spec) as SketchSpec) : null;
}

/** Gambar percakapan ini untuk direvisi AI: daftar bila id kosong, isian lengkap (bentuk buat_gambar) bila terisi. */
export function readSketch(conn: DB, chat: SketchChat, id: unknown): { ok: true; text: string } | Fail {
  const rows = chatSketches(conn, chat.chatId);
  if (id === undefined || id === null) return { ok: true, text: rows.length ? rows.map((r) => `- id ${r.id}: ${r.spec.judul}`).join("\n") : "Belum ada gambar di percakapan ini." };
  const r = rows.find((x) => x.id === id);
  return r ? { ok: true, text: JSON.stringify(r.spec) } : no("Gambar itu tidak ada di percakapan ini.");
}

/** Angka hitungan dan dugaan di gambar beserta asalnya, untuk gambar yang tidak bisa diketuk (PNG). */
export function sourceLines(s: SketchSpec, lang: "id" | "en"): { asal: Origin; text: string }[] {
  const seen = new Set<string>(), out: { asal: Origin; text: string }[] = [];
  for (const v of s.tampak) for (const e of v.elemen) {
    if (!("asal" in e) || !e.asal || e.asal === "data") continue;
    const text = `${e.jenis === "ukuran" ? sizeText(e.nilai, v.satuan, lang) : e.teks}: ${e.sumber}`;
    if (!seen.has(text)) { seen.add(text); out.push({ asal: e.asal, text }); }
  }
  return out;
}

"use client";

import { useId } from "react";
import { finishClock, isClock, typeClock } from "../util";
import { useT } from "./Lang";

const HOURS = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

/**
 * Isian jam 24 jam. Bukan `type="time"`: tampilannya mengikuti pengaturan perangkat, jadi bisa AM/PM.
 * Titik dua ditambahkan sendiri saat mengetik; saat kolom kosong, browser menawarkan jam per 30 menit.
 */
export function TimeInput({ id, name, defaultValue = "", required }: { id: string; name: string; defaultValue?: string; required?: boolean }) {
  const t = useT();
  const list = useId();
  const put = (el: HTMLInputElement, v: string) => { if (el.value !== v) el.value = v; };
  const finish = (el: HTMLInputElement) => {
    put(el, finishClock(el.value));
    el.setCustomValidity(el.value && !isClock(el.value) ? t("Isi jam 00:00 sampai 23:59.", "Enter a time from 00:00 to 23:59.") : "");
  };
  return (
    <>
      <input id={id} name={name} type="text" inputMode="numeric" autoComplete="off" maxLength={5} placeholder="00:00" list={list} required={required} defaultValue={defaultValue}
        onInput={(e) => { e.currentTarget.setCustomValidity(""); put(e.currentTarget, typeClock(e.currentTarget.value)); }}
        onBlur={(e) => finish(e.currentTarget)} onKeyDown={(e) => { if (e.key === "Enter") finish(e.currentTarget); }} />
      <datalist id={list}>{HOURS.map((h) => <option key={h} value={h} />)}</datalist>
    </>
  );
}

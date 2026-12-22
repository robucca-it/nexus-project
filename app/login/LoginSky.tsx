"use client";

import { useState, type PointerEvent } from "react";
import styles from "./sky.module.css";
import { useT } from "@/lib/ui/Lang";

function Swifts() {
  return (
    <>
      {[[0, 0, 1], [-44, -24, 0.88], [-76, 12, 0.78]].map(([x, y, scale], i) => (
        <g key={i} transform={`translate(${x} ${y}) scale(${scale})`}>
          <g className={styles.swift} style={{ animationDelay: `-${i * 1.3}s` }}>
            <path d="M12 0 9-1Q8-4 3-2L-12-4-6 0-12 4 3 2Q8 3 9 1Z" />
            <path className={styles.wings} style={{ animationDelay: `-${i * 0.61}s` }}
              d="M6 0Q2-11-14-13Q-4-9-1 0Q-4 9-14 13Q2 11 6 0" />
          </g>
        </g>
      ))}
    </>
  );
}

export function LoginSky() {
  const t = useT();
  const [paused, setPaused] = useState(false);
  const [gust, setGust] = useState(0);

  function steer(event: PointerEvent<HTMLButtonElement>) {
    if (paused) return;
    const sky = event.currentTarget;
    const rect = sky.getBoundingClientRect();
    sky.style.setProperty("--wind", `${(event.clientX - rect.left) / rect.width - 0.5}`);
    sky.style.setProperty("--lift", `${(event.clientY - rect.top) / rect.height - 0.5}`);
  }

  return (
    <div className={styles.art} data-paused={paused}>
      <button type="button" className={styles.sky} aria-label={t("Terbangkan burung", "Release birds")}
        disabled={paused} onClick={() => setGust(gust + 1)}
        onPointerMove={steer} onPointerDown={steer}
        onPointerLeave={({ currentTarget }) => {
          currentTarget.style.removeProperty("--wind");
          currentTarget.style.removeProperty("--lift");
        }}>
        <span className={styles.frame}>
          <svg viewBox="0 0 1000 1000" aria-hidden="true">
            <g className={styles.clouds}>
              <path className={styles.high} d="M0 0h42l21-4 50-1 18-5 31 1 21 6 62 3-83 3-96-1ZM65 7l66-2 30 2Z" />
              <path className={styles.low} d="M0 0l60-3 27-5 40 1 23 4 64 3-58 2H64ZM-25 6l57-2 46 2Z" />
              <path className={styles.wisp} d="M0 0l36-2 30-5 25 1 13 3 76 3-92 2Z" />
            </g>
            <g className={styles.birds}>
              <g className={styles.flock}><Swifts /></g>
              <g className={styles.distant}><Swifts /></g>
              {gust > 0 && (
                <g key={gust} className={styles.flyby} onAnimationEnd={() => setGust(0)}>
                  <Swifts />
                </g>
              )}
            </g>
          </svg>
        </span>
      </button>
      <button type="button" className={styles.pause} onClick={() => setPaused(!paused)}
        aria-label={paused ? t("Lanjutkan animasi", "Resume animation") : t("Jeda animasi", "Pause animation")}>
        <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d={paused ? "M5 3 17 10 5 17Z" : "M5 4h3v12H5zM12 4h3v12h-3z"} />
        </svg>
      </button>
    </div>
  );
}

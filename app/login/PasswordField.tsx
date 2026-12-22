"use client";

import { useState } from "react";
import { Icon } from "@/lib/ui/Icon";
import styles from "./login.module.css";
import { useT } from "@/lib/ui/Lang";

export function PasswordField() {
  const t = useT();
  const [visible, setVisible] = useState(false);
  return (
    <>
      <label htmlFor="password">{t("Kata sandi", "Password")}</label>
      <div className={styles.field}>
        <Icon name="lock" />
        <input
          id="password"
          name="password"
          type={visible ? "text" : "password"}
          placeholder={t("Kata sandi Anda", "Your password")}
          required
          autoComplete="current-password"
        />
        <button
          type="button"
          aria-label={visible ? t("Sembunyikan kata sandi", "Hide password") : t("Tampilkan kata sandi", "Show password")}
          aria-controls="password"
          onClick={() => setVisible(!visible)}
        >
          <Icon name={visible ? "eyeOff" : "eye"} />
        </button>
      </div>
    </>
  );
}

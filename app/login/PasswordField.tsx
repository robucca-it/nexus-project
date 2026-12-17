"use client";

import { useState } from "react";
import { Icon } from "@/lib/ui/Icon";
import styles from "./login.module.css";

export function PasswordField() {
  const [visible, setVisible] = useState(false);
  return (
    <>
      <label htmlFor="password">Password</label>
      <div className={styles.field}>
        <Icon name="lock" />
        <input
          id="password"
          name="password"
          type={visible ? "text" : "password"}
          placeholder="Password kamu"
          required
          autoComplete="current-password"
        />
        <button
          type="button"
          aria-label={visible ? "Sembunyikan password" : "Lihat password"}
          aria-controls="password"
          onClick={() => setVisible(!visible)}
        >
          <Icon name={visible ? "eyeOff" : "eye"} />
        </button>
      </div>
    </>
  );
}

import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { ThemeToggle } from "@/lib/ui/ThemeToggle";
import { login } from "../actions";
import { LoginSky } from "./LoginSky";
import { PasswordField } from "./PasswordField";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/source-serif-4";
import styles from "./login.module.css";

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  if (await currentUser()) redirect("/");
  return (
    <div className={`auth ${styles.page}`}>
      <header className={styles.header}>
        <div className={styles.wordmark}>
          <svg viewBox="0 0 36 36" width="36" height="36" fill="currentColor" aria-hidden="true">
            <path d="M1 34V2h9l15 19v-7h9v20h-9L10 15v19z" />
            <circle cx="29.5" cy="6.5" r="5" fill="var(--sun)" />
          </svg>
          Narta Dev
        </div>
        <ThemeToggle />
      </header>
      <section className={styles.content}>
        <h1>Selamat datang<span>.</span></h1>
        <p>Masuk ke ruang kerja Studio Narta dan WP Build.</p>
        <div role="status">
          <Flash searchParams={searchParams} />
        </div>
        <form action={login}>
          <label htmlFor="email">Email</label>
          <div className={styles.field}>
            <Icon name="mail" />
            <input id="email" name="email" type="email" placeholder="nama@perusahaan.com" required autoComplete="username" />
          </div>
          <PasswordField />
          <Submit className={styles.submit} pendingText="Memeriksa">
            Masuk <Icon name="arrowRight" />
          </Submit>
        </form>
      </section>
      <LoginSky />
      <footer className={styles.footer}>© {new Date().getFullYear()} Narta Dev</footer>
    </div>
  );
}

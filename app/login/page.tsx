import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { Icon } from "@/lib/ui/Icon";
import { Submit } from "@/lib/ui/Submit";
import { ThemeToggle } from "@/lib/ui/ThemeToggle";
import { login } from "../actions";
import { LoginSky } from "./LoginSky";
import { PasswordField } from "./PasswordField";
import styles from "./login.module.css";

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  if (await currentUser()) redirect("/");
  return (
    <div className={`auth ${styles.page}`}>
      <div className="ambient" aria-hidden="true"><i /><i /><i /></div>
      <section className={styles.card}>
        <header className={styles.header}>
          <span className="logo" aria-hidden="true">N</span>
          <ThemeToggle />
        </header>
        <div className={styles.content}>
          <h1>Welcome back.</h1>
          <div role="status">
            <Flash searchParams={searchParams} />
          </div>
          <form action={login}>
            <label htmlFor="email">Email</label>
            <div className={styles.field}>
              <Icon name="mail" />
              <input id="email" name="email" type="email" placeholder="kamu@email.com" required autoComplete="username" />
            </div>
            <PasswordField />
            <Submit className={styles.submit} pendingText="Lagi dicek…">
              Masuk <Icon name="arrowRight" />
            </Submit>
          </form>
        </div>
      </section>
      <LoginSky />
    </div>
  );
}

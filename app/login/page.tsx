import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { Submit } from "@/lib/ui/Submit";
import { LoginScene } from "@/lib/ui/LoginScene";
import { login } from "../actions";

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  if (await currentUser()) redirect("/");
  return (
    <div className="auth">
      <div className="auth-stage">
        <LoginScene />
        <p className="auth-hint" aria-hidden="true">Seret untuk memutar · ketuk gedung untuk membangun ulang</p>
      </div>
      <div className="auth-side">
        <div className="auth-card">
          <div className="brand"><span className="logo" aria-hidden="true">N</span>Narta Dev</div>
          <h1>Masuk ke ruang kerja.</h1>
          <p className="auth-sub">Studio Narta dan WP Build, dalam satu tempat.</p>
          <Flash searchParams={searchParams} />
          <form action={login}>
            <label htmlFor="email">Email</label>
            <input id="email" name="email" type="email" required autoComplete="username" />
            <label htmlFor="password">Password</label>
            <input id="password" name="password" type="password" required autoComplete="current-password" />
            <Submit pendingText="Memeriksa">Masuk</Submit>
          </form>
        </div>
      </div>
    </div>
  );
}

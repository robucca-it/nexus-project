import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { Submit } from "@/lib/ui/Submit";
import { login } from "../actions";

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  if (await currentUser()) redirect("/");
  return (
    <div className="login">
      <div className="brand"><span className="logo" aria-hidden="true">N</span>Narta Dev</div>
      <div className="panel">
      <h1>Masuk ke ruang kerja</h1>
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
  );
}

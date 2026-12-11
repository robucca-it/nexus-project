import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { Flash, type SearchParams } from "@/lib/ui/Flash";
import { login } from "../actions";

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  if (await currentUser()) redirect("/");
  return (
    <div className="panel" style={{ maxWidth: 380, margin: "60px auto" }}>
      <h1>Narta Dev</h1>
      <Flash searchParams={searchParams} />
      <form action={login}>
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" required autoComplete="username" />
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" required autoComplete="current-password" />
        <div style={{ marginTop: 14 }}>
          <button>Masuk</button>
        </div>
      </form>
    </div>
  );
}

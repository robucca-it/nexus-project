import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { currentUser } from "@/lib/auth";
import { logout } from "./actions";

export const metadata: Metadata = { title: "Narta Ops", robots: { index: false, follow: false } };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  return (
    <html lang="id">
      <body>
        {user ? (
          <div className="shell">
            <nav className="side">
              <div className="brand">Narta Ops</div>
              <Link href="/">Dashboard</Link>
              <Link href="/tasks">Tugas saya</Link>
              <Link href="/leads">Lead &amp; brief</Link>
              <Link href="/projects">Proyek</Link>
              <div className="who">
                {user.name} · {user.agency}
                <form action={logout}>
                  <button className="small ghost" style={{ marginTop: 8 }}>Keluar</button>
                </form>
              </div>
            </nav>
            <main>{children}</main>
          </div>
        ) : (
          <main style={{ margin: "60px auto", maxWidth: 380 }}>{children}</main>
        )}
      </body>
    </html>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { currentUser, isSuperAdmin } from "@/lib/auth";
import { logout } from "./actions";
import { Icon, type IconName } from "@/lib/ui/Icon";
import { ThemeToggle, themeInitScript } from "@/lib/ui/ThemeToggle";

const NAV: [string, string, IconName, string][] = [
  ["/", "Dashboard", "dashboard", "#0071e3"],
  ["/tasks", "Tugas saya", "tasks", "#28a745"],
  ["/leads", "Lead & brief", "leads", "#5856d6"],
  ["/projects", "Proyek", "projects", "#ff9500"],
];

export const metadata: Metadata = { title: "Narta Dev", robots: { index: false, follow: false } };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  return (
    <html lang="id" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        {user ? (
          <div className="shell">
            <nav className="side">
              <div className="brand"><span className="logo" aria-hidden="true">N</span>Narta Dev</div>
              <div className="sec">Ruang kerja</div>
              {NAV.map(([href, label, icon, color]) => (
                <Link key={href} href={href} style={{ "--c": color } as React.CSSProperties}><Icon name={icon} />{label}</Link>
              ))}
              {isSuperAdmin(user) && (
                <>
                  <div className="sec">Admin</div>
                  <Link href="/karyawan" style={{ "--c": "#af52de" } as React.CSSProperties}><Icon name="people" />Karyawan</Link>
                </>
              )}
              <div className="who">
                <span className="logo" aria-hidden="true">{user.name.slice(0, 1).toUpperCase()}</span>
                <Link href="/akun" className="me" title="Akun dan ganti password"><b>{user.name}</b><span>{user.agency === "ALL" ? "Semua agency" : user.agency}</span></Link>
                <ThemeToggle />
                <form action={logout}>
                  <button className="small ghost">Keluar</button>
                </form>
              </div>
            </nav>
            <main>{children}</main>
          </div>
        ) : (
          <main className="bare">{children}</main>
        )}
      </body>
    </html>
  );
}

import Link from "next/link";
import { getT } from "@/lib/i18nServer";

export default async function NotFound() {
  const t = await getT();
  return (
    <div className="panel" style={{ maxWidth: 480, margin: "12vh auto 0" }}>
      <h1>{t("Halaman tidak ditemukan", "Page not found")}</h1>
      <p className="muted">{t("Halaman ini tidak ada atau Anda tidak memiliki akses.", "This page does not exist or you do not have access to it.")}</p>
      <div className="actions"><Link className="btn" href="/">{t("Ke halaman utama", "Go to home page")}</Link></div>
    </div>
  );
}

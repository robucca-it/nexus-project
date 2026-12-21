import Link from "next/link";
import { Icon, type IconName } from "./Icon";

// Kepala halaman yang seragam: tautan kembali (opsional), judul, keterangan, dan aksi di kanan.
export function PageHeader({ title, sub, back, icon, color, children }: {
  title: React.ReactNode; sub?: React.ReactNode; back?: { href: string; label: string }; icon?: IconName; color?: string; children?: React.ReactNode;
}) {
  return (
    <header className="ph" style={color ? ({ "--c": color } as React.CSSProperties) : undefined}>
      {back && <Link className="crumb" href={back.href}><Icon name="back" />{back.label}</Link>}
      <div className="ph-row">
        <div className="ph-t">
          <h1>{icon && <Icon name={icon} />}{title}</h1>
          {sub && <p className="ph-sub">{sub}</p>}
        </div>
        {children && <div className="ph-act">{children}</div>}
      </div>
    </header>
  );
}

// Warna status dipetakan sekali di sini supaya arti warna sama di semua halaman:
// abu = belum mulai/berhenti, biru = berjalan, oranye = menunggu orang lain, hijau = selesai, merah = perlu tindakan.
const TONE: Record<string, string> = {
  draf: "gray", ide: "gray", todo: "gray", ditahan: "gray", batal: "gray", rencana: "gray",
  berjalan: "blue", dikerjakan: "blue", baru: "blue", disetujui: "blue",
  menunggu_dp: "orange", terkirim: "orange", review_klien: "orange", review: "orange", penawaran: "orange", dihubungi: "orange", dipesan: "orange",
  selesai: "green", lunas: "green", deal: "green", terbit: "green", diterima: "green",
  revisi: "red",
};

export function StatusTag({ status, label }: { status: string; label: string }) {
  return <span className={`tag dot t-${TONE[status] ?? "gray"}`}>{label}</span>;
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="empty">
      <b>{title}</b>
      {children && <p>{children}</p>}
    </div>
  );
}

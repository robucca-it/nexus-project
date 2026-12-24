import { Icon, type IconName } from "./Icon";
import { ParticleCanvas } from "./ParticleCanvas";

/**
 * Cincin partikel 3D yang mengisi area halaman fitur yang masih kosong dan bereaksi ke kursor.
 * `title` dan `text` dibacakan pembaca layar; keduanya baru tampil, bersama `icon`, bila WebGL
 * tidak tersedia atau skrip gagal dimuat. Induknya harus flex kolom.
 */
export function ParticleRing({ icon, title, text }: { icon: IconName; title: string; text: string }) {
  return (
    <ParticleCanvas shape="ring" className="ring3d" label={`${title}. ${text}`} fallback={
      <div className="empty room-empty">
        <Icon name={icon} />
        <b>{title}</b>
        <span className="muted">{text}</span>
      </div>
    } />
  );
}

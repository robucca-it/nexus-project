/** Warna garis dan lambang per platform. Platform lain memakai huruf pertama namanya di atas warna netral. */
const COLOR: Record<string, string> = {
  instagram: "#e1306c", tiktok: "#0f8f98", facebook: "#1877f2", youtube: "#e62117", linkedin: "#0a66c2", pinterest: "#e60023",
};
const NOTE = "M12.53.02C13.84 0 15.14.01 16.44 0c.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z";

export const platformColor = (p: string) => COLOR[p] ?? "#6e6e73";

/** Lambang platform. Nama platformnya selalu tertulis di sebelahnya, jadi lambang disembunyikan dari pembaca layar. */
export function PlatformBadge({ platform, name }: { platform: string; name: string }) {
  return (
    <span className={`plat plat-${platform}`} aria-hidden="true">
      {platform === "instagram" ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><rect x="3.5" y="3.5" width="17" height="17" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17" cy="7" r="1.2" fill="currentColor" stroke="none" /></svg>
      ) : platform === "tiktok" ? (
        <svg viewBox="-1 -1 26 26"><path d={NOTE} fill="#25f4ee" transform="translate(-1 -.7)" /><path d={NOTE} fill="#fe2c55" transform="translate(1 .7)" /><path d={NOTE} fill="#fff" /></svg>
      ) : name.slice(0, 1)}
    </span>
  );
}

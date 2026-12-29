import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // better-sqlite3 and @neplex/vectorizer are native modules and pdfkit and fontkit read font data from disk: keep them out of the server bundle.
  serverExternalPackages: ["better-sqlite3", "pdfkit", "fontkit", "@neplex/vectorizer"],
};

export default nextConfig;

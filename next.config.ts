import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // better-sqlite3 is a native module and pdfkit reads its font metrics from disk: keep both out of the server bundle.
  serverExternalPackages: ["better-sqlite3", "pdfkit"],
};

export default nextConfig;

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [{ source: "/work/learning", destination: "/work/knowledge", permanent: true }];
  },
  serverExternalPackages: ['better-sqlite3', 'pdfjs-dist', 'ws'],
};

export default nextConfig;

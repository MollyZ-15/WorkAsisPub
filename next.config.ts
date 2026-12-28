import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [{ source: "/work/learning", destination: "/work/knowledge", permanent: true }];
  },
  serverExternalPackages: ['better-sqlite3', 'pdfjs-dist', 'ws'],
  ...(process.env.WORKASIS_PORTABLE_BUILD === "1" ? {
    output: "standalone" as const,
    outputFileTracingIncludes: {
      "/*": ["./node_modules/better-sqlite3/build/Release/*.node"],
    },
  } : {}),
};

export default nextConfig;

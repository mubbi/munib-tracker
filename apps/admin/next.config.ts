import type { NextConfig } from "next";
import { ADMIN_SECURITY_HEADERS } from "./lib/security-headers";

const nextConfig: NextConfig = {
  transpilePackages: ["@munib-tracker/db", "@munib-tracker/shared"],
  serverExternalPackages: ["pg"],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: ADMIN_SECURITY_HEADERS,
      },
      // RFC 9116: security.txt must be text/plain (static file in public/.well-known).
      {
        source: "/.well-known/security.txt",
        headers: [{ key: "Content-Type", value: "text/plain; charset=utf-8" }],
      },
    ];
  },
};

export default nextConfig;

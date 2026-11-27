import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

/** Headers for every response. Page CSP (with a per-request nonce) is set in src/proxy.ts. */
const baseHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  ...(isProd ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }] : []),
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ["@hyperledger/fabric-gateway", "@grpc/grpc-js", "@hyperledger/fabric-protos", "pg", "pdf-lib", "@pdf-lib/fontkit"],
  // Keep local data (encrypted files, dev ledger), env files and tests out of the standalone bundle.
  outputFileTracingExcludes: { "*": ["./src/**/*", "./.data/**/*", "./.env*", "./tests/**/*"] },
  async headers() {
    return [
      { source: "/:path*", headers: baseHeaders },
      {
        source: "/api/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
      // The archived PDF is shown inside the verification page, so allow same-origin framing.
      {
        source: "/api/verify/:id/file",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        ],
      },
      {
        source: "/api/documents/:id/file",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;

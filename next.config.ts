import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // the lot-stamp font must ship with the functions that stamp (src/lib/stamp.ts)
  outputFileTracingIncludes: {
    "/api/batches": ["./assets/fonts/**"],
    "/api/batches/[id]": ["./assets/fonts/**"],
    "/api/lot-photos": ["./assets/fonts/**"],
  },
  // Canonical host: send www.corta.tech to the apex (one host = one cookie jar for sessions/OAuth).
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.corta.tech" }],
        destination: "https://corta.tech/:path*",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;

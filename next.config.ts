import type { NextConfig } from "next";

// M5: Umami liegt auf t.jonasleuenberger.com (Script und Beacon). Next braucht
// Inline-Scripts für die Hydration, ohne Nonce bleibt 'unsafe-inline'; der
// Dev-Server braucht zusätzlich eval.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""} https://t.jonasleuenberger.com`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https://t.jonasleuenberger.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
  // R2: Team Stats ist in den Ligaseiten aufgegangen. Alte Links und
  // Suchmaschinen-Einträge sollen nicht ins Leere laufen.
  async redirects() {
    return [{ source: "/teamstats", destination: "/ligen", permanent: true }];
  },
};

export default nextConfig;

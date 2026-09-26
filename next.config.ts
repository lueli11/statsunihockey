import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // R2: Team Stats ist in den Ligaseiten aufgegangen. Alte Links und
  // Suchmaschinen-Einträge sollen nicht ins Leere laufen.
  async redirects() {
    return [{ source: "/teamstats", destination: "/ligen", permanent: true }];
  },
};

export default nextConfig;

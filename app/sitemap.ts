import type { MetadataRoute } from "next";

// Nur statische Routen. /players/[id] und /teams/[id] bleiben draussen: sie
// haengen am Datenbestand, die Liste waere bei jedem Build eine andere und
// die Seiten sind ueber /rankings bzw. /teamstats ohnehin verlinkt.
// ACHTUNG: das Projekt ist noch nicht deployt. Der Fallback folgt dem Muster
// der uebrigen Dokploy-Deployments (<name>.dokploy.jonasleuenberger.com), ist
// aber nicht bestaetigt - bei abweichender Domain NEXT_PUBLIC_SITE_URL setzen,
// sonst stehen in der Sitemap URLs, die es nicht gibt.
export const baseUrl =
  process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
  "https://statsunihockey.dokploy.jonasleuenberger.com";

const routes = ["", "/rankings", "/teamstats", "/compare"];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return routes.map((route) => ({
    url: `${baseUrl}${route || "/"}`,
    lastModified,
    changeFrequency: "weekly",
    priority: route === "" ? 1 : 0.7,
  }));
}

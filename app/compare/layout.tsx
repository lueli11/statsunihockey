import type { Metadata } from "next";

// Die Seite selbst ist eine Client-Komponente und kann keine Metadaten setzen.
export const metadata: Metadata = {
  title: "Spielervergleich Unihockey",
  description: "Unihockey-Spielerinnen und -Spieler direkt vergleichen: Tore, Assists, Punkte und Punkte pro Spiel nebeneinander.",
  alternates: { canonical: "/compare" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}

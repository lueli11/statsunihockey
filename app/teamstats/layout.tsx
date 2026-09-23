import type { Metadata } from "next";

// Die Seite selbst ist eine Client-Komponente und kann keine Metadaten setzen.
export const metadata: Metadata = {
  title: "Teamstatistik und Tabellen Unihockey Schweiz",
  description: "Tabellen und Teamstatistiken aller Schweizer Unihockey-Ligen: Tore, Gegentore, Tordifferenz und Schnitt pro Spiel.",
  alternates: { canonical: "/teamstats" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}

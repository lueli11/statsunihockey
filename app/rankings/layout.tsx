import type { Metadata } from "next";

// Die Seite selbst ist eine Client-Komponente und kann keine Metadaten setzen.
export const metadata: Metadata = {
  title: "Topscorer-Rangliste Unihockey Schweiz",
  description: "Topscorer im Schweizer Unihockey: Rangliste nach Punkten, Toren, Assists und Punkten pro Spiel, filterbar nach Saison, Liga und Position.",
  alternates: { canonical: "/rankings" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}

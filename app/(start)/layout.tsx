import type { Metadata } from "next";

// Die Startseite ist eine Client-Komponente und kann keine Metadaten setzen.
// Die Route-Gruppe (start) gibt ihr ein eigenes Layout, ohne den Pfad zu
// ändern. Das canonical führt Suchadressen wie /?q=... auf die Startseite.
export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}

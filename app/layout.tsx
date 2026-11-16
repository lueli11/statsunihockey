import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import NavBar from "./components/NavBar";
import { baseUrl } from "./sitemap";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Kein canonical hier: im Wurzel-Layout gälte es für jede Seite, die es nicht
// selbst überschreibt, und alle zeigten auf die Startseite.
export const metadata: Metadata = {
  metadataBase: new URL(baseUrl),
  title: {
    default: "Unihockey Stats Schweiz – Spieler, Topscorer und Tabellen",
    template: "%s | Unihockey Stats",
  },
  description:
    "Unihockey-Statistiken für die Schweiz: Tore, Assists und Punkte von über 14'000 Spielerinnen und Spielern, Topscorer-Listen, Teamtabellen und Vergleiche über alle Ligen.",
  openGraph: { siteName: "Unihockey Stats", locale: "de_CH", type: "website" },
};

// Sagt Google, dass die Seite eine eigene Suche hat (/?q=...).
const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "Unihockey Stats",
  alternateName: "Unihockey Stats Schweiz",
  url: `${baseUrl}/`,
  inLanguage: "de-CH",
  potentialAction: {
    "@type": "SearchAction",
    target: `${baseUrl}/?q={search_term_string}`,
    "query-input": "required name=search_term_string",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="de"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteJsonLd) }}
        />
        <NavBar />
        {/* Seit 03.11.2026 kein API-Zugang mehr, siehe docs/betrieb.md. */}
        <div className="bg-amber-50 dark:bg-amber-950 border-b border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-100 text-sm">
          <p className="max-w-5xl mx-auto px-4 py-2">
            Die Daten sind auf dem Stand vom 2. November 2026 und werden nicht mehr aktualisiert.
            swissunihockey verlangt für den Datenzugang neu CHF 500 pro Jahr, für ein privates
            Gratisprojekt ist das nicht tragbar. Wer möchte, dass die Seite weiterläuft, zum
            Beispiel ein Verein, der den Zugang übernimmt, kann sich gerne melden:{" "}
            <a href="mailto:jonas.leuenberger@outlook.de" className="underline font-medium">
              jonas.leuenberger@outlook.de
            </a>
          </p>
        </div>
        {children}
        {/* Umami, zentral im Dokploy-Projekt infra. data-domains: lokale Aufrufe zählen nicht. */}
        <script
          defer
          src="https://t.jonasleuenberger.com/t.js"
          data-website-id="0495f9ba-4afa-49f6-93f8-e0d606694d2e"
          data-domains="statsunihockey.jonasleuenberger.com"
        />
      </body>
    </html>
  );
}

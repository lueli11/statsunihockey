"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/", label: "Suche" },
  { href: "/rankings", label: "Rankings" },
  { href: "/spiele", label: "Spiele" },
  { href: "/ligen", label: "Ligen" },
  { href: "/transfers", label: "Transfers" },
  { href: "/compare", label: "Vergleich" },
];

export default function NavBar() {
  const pathname = usePathname();
  return (
    <header className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 sticky top-0 z-10">
      <div className="max-w-5xl mx-auto px-4 flex items-center gap-3 sm:gap-6 h-14 min-w-0">
        {/* Auf dem Handy passen die vier Links nicht neben den Schriftzug -
            und der führt ohnehin aufs selbe Ziel wie "Suche". */}
        <Link
          href="/"
          className="hidden sm:block font-bold text-gray-900 dark:text-gray-100 text-sm whitespace-nowrap"
        >
          Swiss Unihockey
        </Link>
        <nav className="flex items-center gap-1 min-w-0 overflow-x-auto">
          {links.map(({ href, label }) => {
            const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
                  active
                    ? "bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300"
                    : "text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-700"
                }`}
              >
                {label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}

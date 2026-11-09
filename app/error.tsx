"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function Fehler({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  // In Produktion trägt ein Server-Fehler nur den digest, der im Server-Log
  // die passende Zeile findet.
  const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
      <div className="text-center px-4">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Etwas ist schiefgelaufen</h1>
        <p className="mt-2 text-gray-500 dark:text-gray-400">
          Diese Seite konnte nicht geladen werden. Ein erneuter Versuch hilft oft.
        </p>
        {digest && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Fehler-ID: {digest}</p>}
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => retry()}
            className="px-5 py-2.5 bg-blue-600 text-white text-sm font-medium rounded-xl hover:bg-blue-700 transition-colors"
          >
            Erneut versuchen
          </button>
          <Link
            href="/"
            className="px-5 py-2.5 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm font-medium text-gray-700 dark:text-gray-300 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
          >
            Zurück zur Suche
          </Link>
        </div>
      </div>
    </main>
  );
}

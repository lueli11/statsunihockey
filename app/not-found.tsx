import Link from "next/link";

export default function NotFound() {
  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
      <div className="text-center px-4">
        <p className="text-7xl font-bold text-gray-200">404</p>
        <h1 className="mt-4 text-2xl font-bold text-gray-900 dark:text-gray-100">Seite nicht gefunden</h1>
        <p className="mt-2 text-gray-500 dark:text-gray-400">Diese Seite existiert nicht oder wurde verschoben.</p>
        <Link
          href="/"
          className="mt-6 inline-block px-5 py-2.5 bg-blue-600 text-white text-sm font-medium rounded-xl hover:bg-blue-700 transition-colors"
        >
          Zurück zur Suche
        </Link>
      </div>
    </main>
  );
}

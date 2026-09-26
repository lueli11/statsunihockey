// Begrenzt paralleles Abarbeiten. Lag bis zum 20.09.2026 als private Funktion
// in der Team-Stats-Route (seit R2 entfernt); der Sync braucht dieselbe Mechanik, und zwei
// Kopien davon wären eine zu viel.
//
// Gibt wie Promise.allSettled für jeden Eintrag ein Ergebnis zurück, in der
// Reihenfolge der Eingabe - ein Fehlschlag reisst den Rest nicht mit.
export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex++;
      try {
        results[currentIndex] = {
          status: "fulfilled",
          value: await fn(items[currentIndex], currentIndex),
        };
      } catch (error) {
        results[currentIndex] = { status: "rejected", reason: error };
      }
    }
  }

  const anzahlWorker = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: anzahlWorker }, () => worker()));
  return results;
}

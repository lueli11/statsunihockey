// URL- und Pfadparameter. Was nicht passt, wird zum Fallback bzw. null - nie zu
// NaN oder zu einer Zahl über INT4, an der Prisma mit einem 500 scheitert.

export function ganzzahl(raw: string | null | undefined, min: number, max: number, fallback: number): number {
  const n = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function ziffernId(raw: string | null | undefined): number | null {
  return raw && /^\d{1,9}$/.test(raw) ? Number(raw) : null;
}

// ?liga=a&liga=b kommt als Array an.
export function textParam(v: string | string[] | undefined): string | undefined {
  return typeof v === "string" ? v.trim() : undefined;
}

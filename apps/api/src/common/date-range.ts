/** Filtro de rango de fechas (AAAA-MM-DD, ambos inclusive) para un campo de tipo fecha. */
export function dateRange(from?: string | null, to?: string | null): { gte?: Date; lte?: Date } | undefined {
  if (!from && !to) return undefined;
  return {
    ...(from ? { gte: new Date(`${from}T00:00:00.000Z`) } : {}),
    ...(to ? { lte: new Date(`${to}T00:00:00.000Z`) } : {}),
  };
}

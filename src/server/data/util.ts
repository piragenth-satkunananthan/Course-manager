/** True when a Postgres error (possibly wrapped by Drizzle) is a unique violation of `constraint`. */
/** A foreign key still points at the row being deleted (e.g. a class tied to a Session Group). */
export function isForeignKeyViolation(e: unknown) {
  return (((e as { cause?: unknown })?.cause ?? e) as { code?: string })?.code === "23503";
}

export function isUniqueViolation(e: unknown, constraint: string) {
  const pg = ((e as { cause?: unknown })?.cause ?? e) as { code?: string; constraint?: string };
  return pg?.code === "23505" && pg.constraint === constraint;
}

export const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** A rejection is retained in the JSON column, but does not freeze the shift. */
export function hasPendingHandover(value: unknown): boolean {
  return (
    value !== null && typeof value === "object" && "id" in value && typeof value.id === "string"
  );
}

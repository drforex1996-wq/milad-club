/**
 * Arrays are sent as Postgres array literals with an explicit cast in the
 * query ($1::smallint[], $1::uuid[]) so every driver treats them the same.
 * Only call these with values that are already validated (numbers, UUIDs).
 */
export function intArray(values: readonly number[]): string {
  if (!values.every(Number.isInteger)) throw new Error("intArray: non-integer value");
  return `{${values.join(",")}}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuidArray(values: readonly string[]): string {
  if (!values.every((v) => UUID.test(v))) throw new Error("uuidArray: invalid uuid");
  return `{${values.join(",")}}`;
}

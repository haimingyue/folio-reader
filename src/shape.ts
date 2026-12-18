// JSON and IndexedDB boundary helpers. Keep dynamic values unknown until checked.
export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function list(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

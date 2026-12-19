// A single account snapshot bounds memory. Callers receive copies so edits cannot
// mutate the cached result. Comparing persisted content catches every write path.
export function createLocalSnapshotCache<T>(normalize: (raw: string | null) => T) {
  let cached: { key: string; raw: string | null; value: T } | undefined;
  const copy = (value: any): any => {
    if (Array.isArray(value)) return value.map(copy);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)]));
    }
    return value;
  };
  return (key: string, raw: string | null): T => {
    if (!cached || cached.key !== key || cached.raw !== raw) {
      cached = { key, raw, value: normalize(raw) };
    }
    return copy(cached.value);
  };
}

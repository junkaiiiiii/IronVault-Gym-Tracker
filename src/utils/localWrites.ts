// Serialize only local read/modify/write operations. Never wait for the network here.
const pending = new Map<string, Promise<unknown>>();

export function localWrite<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = pending.get(key) || Promise.resolve();
  const next = previous.catch(() => undefined).then(work).finally(() => {
    if (pending.get(key) === next) pending.delete(key);
  });
  pending.set(key, next);
  return next;
}

export function parseStoredList(raw: string | null): any[] {
  if (raw === null) return [];
  const value = JSON.parse(raw);
  if (!Array.isArray(value) || value.some((row) => !row?.id)) {
    throw new Error("Stored records could not be verified. No changes saved.");
  }
  return value;
}

export function commitWorkout(history: any[], workout: any, editing: boolean) {
  const index = history.findIndex((item) => String(item.id) === String(workout.id));
  if (index === -1) {
    if (editing) throw new Error("The workout no longer exists.");
    return [...history, workout];
  }
  if (!editing) {
    if (history[index].startedAt !== workout.startedAt) throw new Error("Workout ID conflict.");
    return history;
  }
  return history.map((item, i) => i === index ? workout : item);
}

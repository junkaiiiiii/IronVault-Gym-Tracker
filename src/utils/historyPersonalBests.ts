import { calculate1RM } from "./helpers";
import { buildRepThresholdRecords } from "./performance";
import { isValidCompletedSet } from "./setCompletion";

// Input is already filtered by exercise, variant, gym and machine brand.
export function annotateHistoryPersonalBests(sessions: any[]) {
  const candidates = sessions.flatMap((session) => session.sets
    .filter((set: any) => isValidCompletedSet(session, set, { includeWarmup: false }))
    .map((set: any) => ({ session, set,
      weight: Number(set.weight) * (session.isKg === false ? 0.45359237 : 1),
      reps: session.is_unilateral ? Math.max(Number(set.repsL), Number(set.repsR)) : Number(set.reps),
    }))).filter((entry) => entry.weight > 0 && entry.reps > 0);
  const labels = new Map<any, string[]>();
  const add = (entry: any, label: string) => { if (entry) labels.set(entry.set, [...(labels.get(entry.set) || []), label]); };
  const best = (score: (entry: any) => number) => candidates.reduce<any>((winner, entry) => score(entry) > 0 && (!winner || score(entry) > score(winner)) ? entry : winner, null);
  add(best((entry) => entry.weight), "Heaviest set");
  add(best((entry) => Number(calculate1RM(String(entry.weight), String(entry.reps)))), "Estimated 1RM");
  buildRepThresholdRecords(candidates, (entry) => entry.reps, (entry) => entry.weight)
    .filter(({ target }) => target > 1).forEach(({ target, item }) => add(item, `${target}+ reps`));
  return sessions.map((session) => ({ ...session, sets: session.sets.map((set: any) => ({ ...set, recordLabels: labels.get(set) || [] })) }));
}

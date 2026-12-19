const identity = (exercise: any) => `${exercise?.name || ""}::${!!exercise?.is_unilateral}`;
const key = (exercise: any) => String(exercise.id);

export function hasBlockExerciseChanges(before: any[], after: any[]) {
  const previous = new Map(before.map((exercise) => [key(exercise), identity(exercise)]));
  return before.length !== after.length || after.some((exercise) => previous.get(key(exercise)) !== identity(exercise));
}

export function applyBlockExerciseChanges(before: any[], after: any[], future: any[], reduceAddedSets = false) {
  const previous = new Map(before.map((exercise) => [key(exercise), exercise]));
  const next = new Map(after.map((exercise) => [key(exercise), exercise]));
  const fresh = (exercise: any) => {
    let sets = (exercise.sets || []).map((set: any) => ({ isWarmup: !!set.isWarmup }));
    const working = sets.map((set: any, index: number) => set.isWarmup ? -1 : index).filter((index: number) => index >= 0);
    if (reduceAddedSets && working.length > 1) sets = sets.filter((_: any, index: number) => index !== working[working.length - 1]);
    return { ...exercise, sets, supersetId: null, supersetOrder: undefined };
  };
  const result = future.flatMap((exercise) => {
    const old = previous.get(key(exercise));
    // A later week's independently replaced exercise is not the original slot anymore.
    if (!old || identity(old) !== identity(exercise)) return [exercise];
    const replacement = next.get(key(exercise));
    if (!replacement) return [];
    return [identity(old) === identity(replacement) ? exercise : fresh(replacement)];
  });
  after.filter((exercise) => !previous.has(key(exercise))).forEach((exercise) => {
    if (!result.some((entry) => key(entry) === key(exercise))) result.push(fresh(exercise));
  });
  return result;
}

export const sameBlockExercise = (a: any, b: any) => !!a && !!b && identity(a) === identity(b);

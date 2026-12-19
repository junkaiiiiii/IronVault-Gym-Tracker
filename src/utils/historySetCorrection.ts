import { LIMITS } from "../constants/limits";
import { parseRpeValue } from "./rpe";
import { isValidCompletedSet } from "./setCompletion";
import { detectWorkoutPRs, getWorkoutPRDisplayCount } from "./performance";

export type HistorySetSource = { workoutId: string; exerciseIndex: number; setIndex: number; original: string };

export function correctHistorySet(history: any[], source: HistorySetSource, values: any) {
  const workout = history.find((item) => item.id === source.workoutId);
  const exercise = workout?.fullWorkoutData?.[source.exerciseIndex];
  const original = exercise?.sets?.[source.setIndex];
  if (!original || JSON.stringify(original) !== source.original) {
    throw new Error("This set has changed. Close history and open it again before editing.");
  }
  const set = { ...original, weight: values.weight, reps: values.reps, repsL: values.repsL, repsR: values.repsR };
  if (values.rpe !== undefined) {
    const rpe = String(values.rpe ?? "").trim();
    if (rpe && parseRpeValue(rpe) === null) throw new Error("RPE must be blank or 1 to 10 in half steps.");
    set.rpe = rpe;
  }
  const reps = exercise.is_unilateral ? [set.repsL, set.repsR] : [set.reps];
  if (!isValidCompletedSet(exercise, set) || Number(set.weight) > LIMITS.setWeightMax ||
      reps.some((value) => !Number.isInteger(Number(value)) || Number(value) > LIMITS.repsMax)) {
    throw new Error("Enter a valid weight and reps for each side before saving.");
  }
  const fullWorkoutData = workout.fullWorkoutData.map((item: any, index: number) =>
    index === source.exerciseIndex ? { ...item, sets: item.sets.map((entry: any, i: number) => i === source.setIndex ? set : entry) } : item);
  const volume = fullWorkoutData.reduce((total: number, item: any) => total + (item.sets || []).reduce((sum: number, entry: any) =>
    isValidCompletedSet(item, entry, { includeWarmup: false }) ? sum + Number(entry.weight) * (item.is_unilateral ? Number(entry.repsL) + Number(entry.repsR) : Number(entry.reps)) : sum, 0), 0);
  const timestamp = (item: any) => Number(item.finishedAt || item.id);
  const prs = detectWorkoutPRs(fullWorkoutData, history.filter((item) => item.id !== workout.id && timestamp(item) < timestamp(workout)), { isKg: workout.isKg !== false, gymId: workout.gymId });
  const count = getWorkoutPRDisplayCount(prs);
  const updated = { ...workout, updatedAt: Math.max(Date.now(), Number(workout.updatedAt || 0) + 1), fullWorkoutData, volume, prs, prType: count ? `${count} PR${count === 1 ? "" : "s"}` : null };
  return { updated, history: history.map((item) => item.id === updated.id ? updated : item) };
}

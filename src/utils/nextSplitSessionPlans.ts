import AsyncStorage from "@react-native-async-storage/async-storage";
import { readAdvancedFeaturesEnabled } from "./advancedFeatures";

import {
  LIMITS,
  cleanLimitedText,
  sanitizeRepsInput,
  sanitizeSetWeightInput,
} from "../constants/limits";
import { formatRpeValue } from "./rpe";

const PREFIX = "@next_split_session_plan";

export type SplitSessionPlanSlot = {
  folderId: string;
  dayNumber: number;
  templateId: string;
};

export type SplitSessionPlanContext = SplitSessionPlanSlot & {
  planId: string;
};

type PlannedSet = {
  plannedWeight?: string;
  plannedReps?: string;
  targetRpe?: string;
};

type PlannedExercise = {
  key: string;
  sets: PlannedSet[];
};

export type NextSplitSessionPlan = SplitSessionPlanSlot & {
  id: string;
  exercises: PlannedExercise[];
  updatedAt: number;
};

const normalizeSlot = (slot: SplitSessionPlanSlot): SplitSessionPlanSlot | null => {
  const folderId = cleanLimitedText(slot?.folderId, 120);
  const templateId = cleanLimitedText(slot?.templateId, 120);
  const dayNumber = Math.round(Number(slot?.dayNumber));
  if (!folderId || !templateId || dayNumber < 1 || dayNumber > 9) return null;
  return { folderId, templateId, dayNumber };
};

const getStorageKey = (uid: string, slot: SplitSessionPlanSlot) =>
  `${PREFIX}_${uid}_${slot.folderId}_${slot.dayNumber}`;

const getExerciseBaseKey = (exercise: any) =>
  cleanLimitedText(
    exercise?.id ||
      exercise?.originalExerciseId ||
      exercise?.exerciseId ||
      exercise?.name ||
      "exercise",
    120,
  ).toLowerCase();

const getExerciseSlotKeys = (exercises: any[]) => {
  const occurrences = new Map<string, number>();
  return exercises.map((exercise) => {
    const baseKey = getExerciseBaseKey(exercise);
    const occurrence = (occurrences.get(baseKey) || 0) + 1;
    occurrences.set(baseKey, occurrence);
    return `${baseKey}#${occurrence}`;
  });
};

const normalizePlannedSet = (set: any): PlannedSet => {
  const plannedWeight = sanitizeSetWeightInput(
    String(set?.plannedWeight || ""),
  );
  const plannedReps = sanitizeRepsInput(String(set?.plannedReps || ""));
  const targetRpe = formatRpeValue(set?.targetRpe);
  return {
    ...(plannedWeight ? { plannedWeight } : {}),
    ...(plannedReps ? { plannedReps } : {}),
    ...(targetRpe ? { targetRpe } : {}),
  };
};

const hasPlannedValue = (set: PlannedSet) =>
  !!(set.plannedWeight || set.plannedReps || set.targetRpe);

const normalizePlan = (value: any): NextSplitSessionPlan | null => {
  const slot = normalizeSlot(value);
  const id = cleanLimitedText(value?.id, 120);
  if (!slot || !id || !Array.isArray(value?.exercises)) return null;

  const exercises = value.exercises
    .slice(0, LIMITS.exercisesPerWorkout)
    .map((exercise: any) => {
      const key = cleanLimitedText(exercise?.key, 150).toLowerCase();
      const sets = (Array.isArray(exercise?.sets) ? exercise.sets : [])
        .slice(0, LIMITS.workingSetsPerExercise)
        .map(normalizePlannedSet);
      while (sets.length > 0 && !hasPlannedValue(sets[sets.length - 1])) {
        sets.pop();
      }
      return { key, sets };
    })
    .filter(
      (exercise: PlannedExercise) =>
        exercise.key && exercise.sets.some(hasPlannedValue),
    );

  if (exercises.length === 0) return null;
  return {
    ...slot,
    id,
    exercises,
    updatedAt: Number(value?.updatedAt) || Date.now(),
  };
};

const buildPlanFromTemplate = (
  slot: SplitSessionPlanSlot,
  template: any,
): NextSplitSessionPlan | null => {
  const normalizedSlot = normalizeSlot(slot);
  if (!normalizedSlot || String(template?.id || "") !== normalizedSlot.templateId) {
    return null;
  }

  const exercises = Array.isArray(template?.exercises) ? template.exercises : [];
  const keys = getExerciseSlotKeys(exercises);
  const plannedExercises = exercises.map((exercise: any, index: number) => ({
    key: keys[index],
    sets: (Array.isArray(exercise?.sets) ? exercise.sets : [])
      .filter((set: any) => !set?.isWarmup)
      .slice(0, LIMITS.workingSetsPerExercise)
      .map(normalizePlannedSet),
  }));

  return normalizePlan({
    ...normalizedSlot,
    id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    exercises: plannedExercises,
    updatedAt: Date.now(),
  });
};

export const readNextSplitSessionPlan = async (
  uid: string | undefined | null,
  slot: SplitSessionPlanSlot,
): Promise<NextSplitSessionPlan | null> => {
  const normalizedSlot = normalizeSlot(slot);
  if (!uid || !normalizedSlot) return null;

  try {
    const key = getStorageKey(uid, normalizedSlot);
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const plan = normalizePlan(JSON.parse(raw));
    if (!plan || plan.templateId !== normalizedSlot.templateId) {
      await AsyncStorage.removeItem(key);
      return null;
    }
    return plan;
  } catch {
    return null;
  }
};

export const saveNextSplitSessionPlan = async (
  uid: string | undefined | null,
  slot: SplitSessionPlanSlot,
  template: any,
): Promise<NextSplitSessionPlan | null> => {
  const normalizedSlot = normalizeSlot(slot);
  if (!uid || !normalizedSlot) return null;
  const key = getStorageKey(uid, normalizedSlot);
  const plan = buildPlanFromTemplate(normalizedSlot, template);
  if (!plan) {
    await AsyncStorage.removeItem(key);
    return null;
  }
  await AsyncStorage.setItem(key, JSON.stringify(plan));
  return plan;
};

export const clearNextSplitSessionPlan = async (
  uid: string | undefined | null,
  slot: SplitSessionPlanSlot,
) => {
  const normalizedSlot = normalizeSlot(slot);
  if (!uid || !normalizedSlot) return;
  await AsyncStorage.removeItem(getStorageKey(uid, normalizedSlot));
};

export const applyNextSplitSessionPlan = (
  template: any,
  plan: NextSplitSessionPlan | null,
) => {
  const copy = JSON.parse(JSON.stringify(template || {}));
  const exercises = Array.isArray(copy?.exercises) ? copy.exercises : [];
  const keys = getExerciseSlotKeys(exercises);
  const plannedByKey = new Map(
    (plan?.exercises || []).map((exercise) => [exercise.key, exercise]),
  );

  copy.exercises = exercises.map((exercise: any, exerciseIndex: number) => {
    const plannedExercise = plannedByKey.get(keys[exerciseIndex]);
    let workingIndex = 0;
    return {
      ...exercise,
      sets: (Array.isArray(exercise?.sets) ? exercise.sets : []).map(
        (set: any) => {
          const cleaned = { ...set };
          delete cleaned.plannedWeight;
          delete cleaned.plannedReps;
          delete cleaned.targetRpe;
          if (cleaned.isWarmup) return cleaned;
          const plannedSet = plannedExercise?.sets?.[workingIndex++] || {};
          return { ...cleaned, ...plannedSet };
        },
      ),
    };
  });
  return copy;
};

export const prepareTemplateWithNextSplitSessionPlan = async (
  uid: string | undefined | null,
  slot: SplitSessionPlanSlot,
  template: any,
): Promise<{
  template: any;
  context: SplitSessionPlanContext | null;
}> => {
  if (!(await readAdvancedFeaturesEnabled(uid))) {
    return { template: applyNextSplitSessionPlan(template, null), context: null };
  }
  const plan = await readNextSplitSessionPlan(uid, slot);
  if (!plan) return { template, context: null };
  return {
    template: applyNextSplitSessionPlan(template, plan),
    context: {
      folderId: plan.folderId,
      dayNumber: plan.dayNumber,
      templateId: plan.templateId,
      planId: plan.id,
    },
  };
};

export const consumeNextSplitSessionPlan = async (
  uid: string | undefined | null,
  context: SplitSessionPlanContext | undefined | null,
): Promise<boolean> => {
  if (!uid || !context?.planId) return false;
  const current = await readNextSplitSessionPlan(uid, context);
  if (!current || current.id !== context.planId) return false;
  await clearNextSplitSessionPlan(uid, context);
  return true;
};

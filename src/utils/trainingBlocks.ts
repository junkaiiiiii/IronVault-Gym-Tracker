import AsyncStorage from "@react-native-async-storage/async-storage";
import { localWrite, parseStoredList } from "./localWrites";
import {
  collection,
  doc,
  getDocs,
  setDoc,
  writeBatch,
} from "firebase/firestore";

import { auth, db } from "../config/firebaseConfig";
import { LIMITS, cleanLimitedText } from "../constants/limits";
import { genId } from "./helpers";

export type TrainingBlockDayType = "rest" | "template";
export type TrainingBlockDeloadMode = "reduceSets" | "keepSets";

export type TrainingBlockPlannedSet = {
  isWarmup: boolean;
  plannedWeight?: string;
  plannedReps?: string;
  targetRpe?: string;
};

export type TrainingBlockDay = {
  dayNumber: number;
  type: TrainingBlockDayType;
  label: string;
  template: any | null;
};

export const countPlannedWeights = (day: TrainingBlockDay): number => {
  if (day.type !== "template") return 0;
  return (day.template?.exercises || []).reduce(
    (total: number, exercise: any) => total + (exercise.sets || []).filter(
      (set: any) => !set.isWarmup &&
        String(set.plannedWeight ?? "").trim() !== "" &&
        Number.isFinite(Number(set.plannedWeight)) && Number(set.plannedWeight) >= 0,
    ).length,
    0,
  );
};

export type TrainingBlockWeek = {
  id: string;
  weekNumber: number;
  isDeload: boolean;
  deloadMode: TrainingBlockDeloadMode | null;
  days: TrainingBlockDay[];
  updatedAt: number;
};

export type TrainingBlockPauseState = {
  pausedAt: number;
  weekNumber: number;
  dayNumber: number;
  resumeDate?: number | null;
};

export type TrainingBlockScheduleOverride = {
  type: TrainingBlockDayType;
  label: string;
  template?: any | null;
  sourceDate?: string;
  sourceWeekNumber?: number;
  sourceDayNumber?: number;
};

export type TrainingBlock = {
  id: string;
  name: string;
  startDate: number;
  weekCount: number;
  deloadWeeks: number[];
  repeat: boolean;
  status: "scheduled" | "active" | "paused" | "disabled";
  unit: "KG" | "LBS";
  sourceDays: TrainingBlockDay[];
  weeks: TrainingBlockWeek[];
  pauseState?: TrainingBlockPauseState | null;
  scheduleOverrides?: Record<string, TrainingBlockScheduleOverride>;
  acknowledgedThrough?: number;
  participationStartDate?: number;
  lastPreparedCycle?: number;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
};

export type TrainingBlockOccurrence = {
  block: TrainingBlock;
  date: number;
  dateKey: string;
  absoluteDay: number;
  cycleNumber: number;
  weekNumber: number;
  dayNumber: number;
  isDeload: boolean;
  day: TrainingBlockDay;
  displayName: string;
};

type DeletedTrainingBlockRecord = { id: string; deletedAt: number };

const MIN_WEEKS = 3;
const MAX_WEEKS = 24;
const MAX_BLOCKS = 20;
const cloudWriteQueues = new Map<string, Promise<void>>();

export const trainingBlocksStorageKey = (uid: string) =>
  `@training_blocks_${uid}`;
const trainingBlockTombstonesKey = (uid: string) =>
  `@deleted_training_blocks_${uid}`;

export const startOfLocalDay = (value: number | Date = Date.now()) => {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

export const addLocalDays = (value: number, days: number) => {
  const date = new Date(startOfLocalDay(value));
  date.setDate(date.getDate() + days);
  return date.getTime();
};

const getLocalCalendarDayDifference = (later: number, earlier: number) => {
  const laterDate = new Date(startOfLocalDay(later));
  const earlierDate = new Date(startOfLocalDay(earlier));
  const laterUtc = Date.UTC(
    laterDate.getFullYear(),
    laterDate.getMonth(),
    laterDate.getDate(),
  );
  const earlierUtc = Date.UTC(
    earlierDate.getFullYear(),
    earlierDate.getMonth(),
    earlierDate.getDate(),
  );
  return Math.round((laterUtc - earlierUtc) / (24 * 60 * 60 * 1000));
};

export const getLocalDateKey = (value: number | Date = Date.now()) => {
  const date = value instanceof Date ? value : new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export const parseLocalDateInput = (value: string) => {
  const match = String(value || "")
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (
    date.getFullYear() !== Number(match[1]) ||
    date.getMonth() !== Number(match[2]) - 1 ||
    date.getDate() !== Number(match[3])
  ) {
    return null;
  }
  return startOfLocalDay(date);
};

export const formatTrainingBlockDate = (value: number) =>
  new Date(value).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const deepClone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

const normalizeNumberList = (value: any, min: number, max: number) =>
  Array.from(
    new Set(
      (Array.isArray(value) ? value : [])
        .map(Number)
        .filter((item) => Number.isInteger(item) && item >= min && item <= max),
    ),
  ).sort((a, b) => a - b);

const normalizePlannedValue = (value: any, maxLength = 7) => {
  const cleaned = String(value ?? "").trim().slice(0, maxLength);
  return cleaned || undefined;
};

const sanitizeTemplateSnapshot = (template: any, id: string) => ({
  ...deepClone(template || {}),
  id,
  name:
    cleanLimitedText(template?.name || "Training Day", LIMITS.nameChars) ||
    "Training Day",
  exercises: (Array.isArray(template?.exercises) ? template.exercises : [])
    .slice(0, LIMITS.exercisesPerWorkout)
    .map((exercise: any, exerciseIndex: number) => {
      const source =
        typeof exercise === "string" ? { name: exercise, sets: 1 } : exercise || {};
      const rawSets = Array.isArray(source.sets)
        ? source.sets
        : Array.from({ length: Math.max(1, Number(source.sets || 1)) }).map(
            () => ({ isWarmup: false }),
          );
      return {
        ...deepClone(source),
        id: source.id || genId(`tb-ex-${exerciseIndex}-`),
        name:
          cleanLimitedText(source.name || "Exercise", LIMITS.nameChars) ||
          "Exercise",
        sets: rawSets
          .slice(
            0,
            LIMITS.warmupSetsPerExercise + LIMITS.workingSetsPerExercise,
          )
          .map((set: any) => ({
            isWarmup: !!set?.isWarmup,
            plannedWeight: normalizePlannedValue(set?.plannedWeight),
            plannedReps: normalizePlannedValue(set?.plannedReps, 2),
            targetRpe: normalizePlannedValue(set?.targetRpe, 4),
          })),
      };
    }),
});

const sanitizeScheduleOverrides = (
  value: any,
  blockId: string,
): Record<string, TrainingBlockScheduleOverride> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, TrainingBlockScheduleOverride> = {};
  Object.entries(value)
    .sort(([left], [right]) => left.localeCompare(right))
    .slice(-200)
    .forEach(([dateKey, raw]: [string, any]) => {
      if (!parseLocalDateInput(dateKey)) return;
      if (raw?.type === "rest") {
        result[dateKey] = {
          type: "rest",
          label:
            cleanLimitedText(raw?.label || "Rest", LIMITS.nameChars) ||
            "Rest",
          template: null,
        };
        return;
      }
      if (raw?.type !== "template") return;
      const sourceWeekNumber = Math.max(
        0,
        Math.min(MAX_WEEKS, Math.round(Number(raw?.sourceWeekNumber) || 0)),
      );
      const sourceDayNumber = Math.max(
        0,
        Math.min(7, Math.round(Number(raw?.sourceDayNumber) || 0)),
      );
      const template = raw?.template
        ? sanitizeTemplateSnapshot(
            raw.template,
            `tb-${blockId}-override-${dateKey}`,
          )
        : null;
      if (!template && (!sourceWeekNumber || !sourceDayNumber)) return;
      result[dateKey] = {
        type: "template",
        label:
          cleanLimitedText(
            raw?.label || template?.name || "Training",
            LIMITS.nameChars,
          ) || "Training",
        template: template || undefined,
        sourceDate: parseLocalDateInput(raw?.sourceDate)
          ? String(raw.sourceDate)
          : undefined,
        sourceWeekNumber: sourceWeekNumber || undefined,
        sourceDayNumber: sourceDayNumber || undefined,
      };
    });
  return result;
};

const createRestDay = (dayNumber: number): TrainingBlockDay => ({
  dayNumber,
  type: "rest",
  label: "Rest",
  template: null,
});

const normalizeTrainingBlockDay = (
  day: any,
  blockId: string,
  weekNumber: number,
  dayNumber: number,
): TrainingBlockDay => {
  if (day?.type !== "template" || !day?.template) return createRestDay(dayNumber);
  const templateId = `tb-${blockId}-w${weekNumber}-d${dayNumber}`;
  const template = sanitizeTemplateSnapshot(day.template, templateId);
  return {
    dayNumber,
    type: "template",
    label:
      cleanLimitedText(day?.label || template.name, LIMITS.nameChars) ||
      `Day ${dayNumber}`,
    template,
  };
};

const normalizeTrainingBlockWeek = (
  week: any,
  blockId: string,
  weekNumber: number,
  deloadWeeks: number[],
  fallbackUpdatedAt: number,
): TrainingBlockWeek => {
  const isDeload = deloadWeeks.includes(weekNumber);
  return {
    id: `${blockId}-week-${weekNumber}`,
    weekNumber,
    isDeload,
    deloadMode: isDeload
      ? week?.deloadMode === "keepSets"
        ? "keepSets"
        : "reduceSets"
      : null,
    days: Array.from({ length: 7 }, (_, index) => {
      const dayNumber = index + 1;
      const source = Array.isArray(week?.days)
        ? week.days.find((candidate: any) => Number(candidate?.dayNumber) === dayNumber)
        : null;
      return normalizeTrainingBlockDay(
        source,
        blockId,
        weekNumber,
        dayNumber,
      );
    }),
    updatedAt: Number(week?.updatedAt) || fallbackUpdatedAt,
  };
};

export const sanitizeTrainingBlock = (block: any): TrainingBlock => {
  const now = Date.now();
  const id = String(block?.id || genId("block-"));
  const startDate = startOfLocalDay(Number(block?.startDate) || now);
  const createdAt = Number(block?.createdAt) || startDate;
  const updatedAt = Number(block?.updatedAt) || createdAt;
  const weekCount = Math.max(
    MIN_WEEKS,
    Math.min(MAX_WEEKS, Math.round(Number(block?.weekCount) || MIN_WEEKS)),
  );
  const deloadWeeks = normalizeNumberList(block?.deloadWeeks, 1, weekCount);
  const weeks = Array.from({ length: weekCount }, (_, index) => {
    const weekNumber = index + 1;
    const source = Array.isArray(block?.weeks)
      ? block.weeks.find(
          (candidate: any) => Number(candidate?.weekNumber) === weekNumber,
        )
      : null;
    return normalizeTrainingBlockWeek(
      source,
      id,
      weekNumber,
      deloadWeeks,
      source ? updatedAt : 0,
    );
  });
  const sourceDays = Array.from({ length: 7 }, (_, index) => {
    const dayNumber = index + 1;
    const source = Array.isArray(block?.sourceDays)
      ? block.sourceDays.find(
          (candidate: any) => Number(candidate?.dayNumber) === dayNumber,
        )
      : weeks[0]?.days.find((candidate) => candidate.dayNumber === dayNumber);
    return normalizeTrainingBlockDay(source, id, 1, dayNumber);
  });
  const status = ["scheduled", "active", "paused", "disabled"].includes(
    block?.status,
  )
    ? block.status
    : "scheduled";

  return {
    id,
    name:
      cleanLimitedText(block?.name || "Training Block", LIMITS.nameChars) ||
      "Training Block",
    startDate,
    weekCount,
    deloadWeeks,
    repeat: block?.repeat !== false,
    status,
    unit: block?.unit === "LBS" ? "LBS" : "KG",
    sourceDays,
    weeks,
    pauseState:
      block?.pauseState && status === "paused"
        ? {
            pausedAt: startOfLocalDay(block.pauseState.pausedAt || now),
            weekNumber: Math.max(
              1,
              Math.min(weekCount, Number(block.pauseState.weekNumber) || 1),
            ),
            dayNumber: Math.max(
              1,
              Math.min(7, Number(block.pauseState.dayNumber) || 1),
            ),
            resumeDate: block.pauseState.resumeDate
              ? startOfLocalDay(block.pauseState.resumeDate)
              : null,
          }
        : null,
    scheduleOverrides: sanitizeScheduleOverrides(block?.scheduleOverrides, id),
    acknowledgedThrough: Number(block?.acknowledgedThrough) ||
      addLocalDays(Number(block?.startDate) || now, -1),
    participationStartDate: startOfLocalDay(Number(block?.participationStartDate) || Math.max(startDate, createdAt)),
    lastPreparedCycle: Math.max(0, Number(block?.lastPreparedCycle) || 0),
    createdAt,
    updatedAt,
    deletedAt: Number(block?.deletedAt) || undefined,
  };
};

export const sanitizeTrainingBlocks = (blocks: any[] = []) => {
  const byId = new Map<string, TrainingBlock>();
  (Array.isArray(blocks) ? blocks : []).forEach((raw) => {
    if (!raw || raw.deletedAt) return;
    const block = sanitizeTrainingBlock(raw);
    const existing = byId.get(block.id);
    if (!existing || block.updatedAt >= existing.updatedAt) byId.set(block.id, block);
  });
  return Array.from(byId.values())
    .sort((a, b) => a.startDate - b.startDate || a.createdAt - b.createdAt)
    .slice(0, MAX_BLOCKS);
};

const reduceOneWorkingSet = (template: any) => ({
  ...template,
  exercises: (Array.isArray(template?.exercises) ? template.exercises : []).map(
    (exercise: any) => {
      const sets = Array.isArray(exercise?.sets) ? exercise.sets : [];
      const workingIndexes = sets
        .map((set: any, index: number) => (!set?.isWarmup ? index : -1))
        .filter((index: number) => index >= 0);
      if (workingIndexes.length <= 1) return exercise;
      const indexToRemove = workingIndexes[workingIndexes.length - 1];
      return {
        ...exercise,
        sets: sets.filter((_: any, index: number) => index !== indexToRemove),
      };
    },
  ),
});

const copySourceDaysIntoWeek = (
  blockId: string,
  weekNumber: number,
  sourceDays: any[],
  templates: any[],
  deloadMode: TrainingBlockDeloadMode | null,
): TrainingBlockWeek => {
  const templateMap = new Map(
    (Array.isArray(templates) ? templates : []).map((template: any) => [
      String(template?.id || ""),
      template,
    ]),
  );
  const now = Date.now();
  return {
    id: `${blockId}-week-${weekNumber}`,
    weekNumber,
    isDeload: deloadMode !== null,
    deloadMode,
    days: Array.from({ length: 7 }, (_, index) => {
      const dayNumber = index + 1;
      const sourceDay = (Array.isArray(sourceDays) ? sourceDays : []).find(
        (day: any) => Number(day?.dayNumber) === dayNumber,
      );
      const sourceTemplate = sourceDay?.template
        ? sourceDay.template
        : sourceDay?.templateId
          ? templateMap.get(String(sourceDay.templateId))
          : null;
      if (sourceDay?.type !== "template" || !sourceTemplate) {
        return createRestDay(dayNumber);
      }
      const id = `tb-${blockId}-w${weekNumber}-d${dayNumber}`;
      const snapshot = sanitizeTemplateSnapshot(sourceTemplate, id);
      return {
        dayNumber,
        type: "template" as const,
        label:
          cleanLimitedText(
            sourceDay?.label || sourceTemplate?.name || `Day ${dayNumber}`,
            LIMITS.nameChars,
          ) || `Day ${dayNumber}`,
        template:
          deloadMode === "reduceSets" ? reduceOneWorkingSet(snapshot) : snapshot,
      };
    }),
    updatedAt: now,
  };
};

export const createTrainingBlock = ({
  name,
  startDate,
  weekCount,
  deloadWeeks,
  deloadMode = "reduceSets",
  repeat = true,
  unit,
  sourceDays,
  templates,
}: {
  name: string;
  startDate: number;
  weekCount: number;
  deloadWeeks: number[];
  deloadMode?: TrainingBlockDeloadMode;
  repeat?: boolean;
  unit: "KG" | "LBS";
  sourceDays: any[];
  templates: any[];
}): TrainingBlock => {
  const now = Date.now();
  const id = genId("block-");
  const safeWeekCount = Math.max(
    MIN_WEEKS,
    Math.min(MAX_WEEKS, Math.round(Number(weekCount) || MIN_WEEKS)),
  );
  const safeDeloadWeeks = normalizeNumberList(deloadWeeks, 1, safeWeekCount);
  const weeks = Array.from({ length: safeWeekCount }, (_, index) =>
    copySourceDaysIntoWeek(
      id,
      index + 1,
      sourceDays,
      templates,
      safeDeloadWeeks.includes(index + 1) ? deloadMode : null,
    ),
  );
  const sourceDaysSnapshot = copySourceDaysIntoWeek(
    id,
    1,
    sourceDays,
    templates,
    null,
  ).days;

  return sanitizeTrainingBlock({
    id,
    name,
    startDate,
    weekCount: safeWeekCount,
    deloadWeeks: safeDeloadWeeks,
    repeat,
    status: startOfLocalDay(startDate) > startOfLocalDay(now) ? "scheduled" : "active",
    unit,
    sourceDays: sourceDaysSnapshot,
    weeks,
    acknowledgedThrough: addLocalDays(Math.max(startDate, startOfLocalDay(now)), -1),
    participationStartDate: Math.max(startDate, startOfLocalDay(now)),
    lastPreparedCycle: 0,
    createdAt: now,
    updatedAt: now,
  });
};

export const regenerateTrainingBlockWeek = (
  block: TrainingBlock,
  weekNumber: number,
  deloadMode: TrainingBlockDeloadMode | null,
): TrainingBlock => {
  const sourceDays = block.sourceDays.map((day) => ({
    ...day,
    template: day.template ? deepClone(day.template) : null,
  }));
  const templateList = sourceDays
    .map((day) => day.template)
    .filter(Boolean);
  const nextWeek = copySourceDaysIntoWeek(
    block.id,
    weekNumber,
    sourceDays,
    templateList,
    deloadMode,
  );
  const deloadWeeks = deloadMode
    ? normalizeNumberList([...block.deloadWeeks, weekNumber], 1, block.weekCount)
    : block.deloadWeeks.filter((value) => value !== weekNumber);
  return sanitizeTrainingBlock({
    ...block,
    deloadWeeks,
    weeks: block.weeks.map((week) =>
      week.weekNumber === weekNumber ? nextWeek : week,
    ),
    updatedAt: Date.now(),
  });
};

export const clearTrainingBlockPlannedValues = (block: TrainingBlock) => {
  const now = Date.now();
  return sanitizeTrainingBlock({
    ...block,
    weeks: block.weeks.map((week) => ({
      ...week,
      updatedAt: now,
      days: week.days.map((day) => ({
        ...day,
        template: day.template
          ? {
              ...day.template,
              exercises: (day.template.exercises || []).map((exercise: any) => ({
                ...exercise,
                sets: (exercise.sets || []).map((set: any) => ({
                  isWarmup: !!set.isWarmup,
                })),
              })),
            }
          : null,
      })),
    })),
    updatedAt: now,
  });
};

export const getTrainingBlockOccurrence = (
  blockInput: TrainingBlock,
  value: number = Date.now(),
): TrainingBlockOccurrence | null => {
  const block = sanitizeTrainingBlock(blockInput);
  if (block.status === "disabled" || block.status === "paused") return null;
  const date = startOfLocalDay(value);
  if (date < block.startDate) return null;
  const absoluteDay = getLocalCalendarDayDifference(date, block.startDate);
  const totalDays = block.weekCount * 7;
  if (!block.repeat && absoluteDay >= totalDays) return null;
  const cycleNumber = Math.floor(absoluteDay / totalDays);
  const cycleDay = absoluteDay % totalDays;
  const weekNumber = Math.floor(cycleDay / 7) + 1;
  const dayNumber = (cycleDay % 7) + 1;
  const week = block.weeks.find((item) => item.weekNumber === weekNumber);
  if (!week) return null;
  const baseDay =
    week.days.find((item) => item.dayNumber === dayNumber) || createRestDay(dayNumber);
  const dateKey = getLocalDateKey(date);
  const override = block.scheduleOverrides?.[dateKey];
  const overrideSourceTemplate =
    override?.type === "template" &&
    override.sourceWeekNumber &&
    override.sourceDayNumber
      ? block.weeks
          .find((item) => item.weekNumber === override.sourceWeekNumber)
          ?.days.find((item) => item.dayNumber === override.sourceDayNumber)
          ?.template
      : null;
  const day: TrainingBlockDay = override
    ? {
        dayNumber,
        type: override.type,
        label: override.label,
        template:
          override.type === "template"
            ? overrideSourceTemplate || override.template || null
            : null,
      }
    : baseDay;
  const baseLabel = `W${weekNumber}D${dayNumber} · ${day.label || (day.type === "rest" ? "Rest" : "Training")}`;
  return {
    block,
    date,
    dateKey,
    absoluteDay,
    cycleNumber,
    weekNumber,
    dayNumber,
    isDeload: week.isDeload,
    day,
    displayName: week.isDeload ? `${baseLabel} · Deload` : baseLabel,
  };
};

export const findCurrentTrainingBlockOccurrence = (
  blocks: TrainingBlock[],
  value: number = Date.now(),
) => {
  const date = startOfLocalDay(value);
  return sanitizeTrainingBlocks(blocks)
    .filter((block) => block.status !== "disabled" && block.startDate <= date)
    .sort((a, b) => b.startDate - a.startDate)
    .map((block) => getTrainingBlockOccurrence(block, date))
    .find(Boolean) || null;
};

export const isTrainingBlockDayPast = (
  block: TrainingBlock,
  weekNumber: number,
  dayNumber: number,
  now = Date.now(),
) => {
  const position = block.status === "paused"
    ? block.pauseState
    : getTrainingBlockOccurrence(block, now);
  if (!position) return false;
  return (weekNumber - 1) * 7 + dayNumber <
    (position.weekNumber - 1) * 7 + position.dayNumber;
};

export const getTrainingBlockDateRange = (block: TrainingBlock) => ({
  start: block.startDate,
  end: addLocalDays(block.startDate, block.weekCount * 7 - 1),
});

export const findTrainingBlockConflicts = (
  blocks: TrainingBlock[],
  candidate: TrainingBlock,
) => {
  const candidateRange = getTrainingBlockDateRange(candidate);
  return sanitizeTrainingBlocks(blocks).filter((block) => {
    if (block.id === candidate.id || block.status === "disabled") return false;
    const range = getTrainingBlockDateRange(block);
    return candidateRange.start <= range.end && candidateRange.end >= range.start;
  });
};

export const pauseTrainingBlock = (
  block: TrainingBlock,
  resumeDate?: number | null,
) => {
  const occurrence = getTrainingBlockOccurrence(block, Date.now());
  return sanitizeTrainingBlock({
    ...block,
    status: "paused",
    pauseState: {
      pausedAt: startOfLocalDay(Date.now()),
      weekNumber: occurrence?.weekNumber || 1,
      dayNumber: occurrence?.dayNumber || 1,
      resumeDate: resumeDate ? startOfLocalDay(resumeDate) : null,
    },
    updatedAt: Date.now(),
  });
};

export const resumeTrainingBlock = (
  block: TrainingBlock,
  weekNumber: number,
  dayNumber: number,
  resumeDate: number,
  now: number = Date.now(),
) => {
  const safeWeek = Math.max(1, Math.min(block.weekCount, Math.round(weekNumber)));
  const safeDay = Math.max(1, Math.min(7, Math.round(dayNumber)));
  const safeResumeDate = startOfLocalDay(resumeDate);
  const today = startOfLocalDay(now);
  if (safeResumeDate > today) {
    return sanitizeTrainingBlock({
      ...block,
      status: "paused",
      pauseState: {
        pausedAt: today,
        weekNumber: safeWeek,
        dayNumber: safeDay,
        resumeDate: safeResumeDate,
      },
      updatedAt: Date.now(),
    });
  }
  const offset = (safeWeek - 1) * 7 + safeDay - 1;
  return sanitizeTrainingBlock({
    ...block,
    startDate: addLocalDays(safeResumeDate, -offset),
    status: "active",
    pauseState: null,
    acknowledgedThrough: addLocalDays(safeResumeDate, -1),
    participationStartDate: safeResumeDate,
    updatedAt: Date.now(),
  });
};

export const skipTrainingBlockOccurrence = (
  block: TrainingBlock,
  value: number,
) => {
  const occurrence = getTrainingBlockOccurrence(block, value);
  if (!occurrence || occurrence.day.type !== "template") return block;
  return sanitizeTrainingBlock({
    ...block,
    scheduleOverrides: {
      ...(block.scheduleOverrides || {}),
      [occurrence.dateKey]: {
        type: "rest",
        label: "Skipped",
        template: null,
      },
    },
    updatedAt: Date.now(),
  });
};

export const rescheduleOccurrenceToRestDay = (
  block: TrainingBlock,
  sourceDate: number,
  targetDate: number,
) => {
  const source = getTrainingBlockOccurrence(block, sourceDate);
  const target = getTrainingBlockOccurrence(block, targetDate);
  if (
    !source ||
    !target ||
    source.weekNumber !== target.weekNumber ||
    source.day.type !== "template" ||
    target.day.type !== "rest" ||
    !!block.scheduleOverrides?.[source.dateKey] ||
    !!block.scheduleOverrides?.[target.dateKey]
  ) {
    return block;
  }
  return sanitizeTrainingBlock({
    ...block,
    scheduleOverrides: {
      ...(block.scheduleOverrides || {}),
      [source.dateKey]: {
        type: "rest",
        label: "Rest",
        template: null,
      },
      [target.dateKey]: {
        type: "template",
        label: source.day.label,
        sourceDate: source.dateKey,
        sourceWeekNumber: source.weekNumber,
        sourceDayNumber: source.dayNumber,
      },
    },
    updatedAt: Date.now(),
  });
};

export const findFutureRestDatesInWeek = (
  block: TrainingBlock,
  sourceDate: number,
  notBefore: number = sourceDate,
) => {
  const source = getTrainingBlockOccurrence(block, sourceDate);
  if (!source) return [];
  const dates: number[] = [];
  for (let offset = 1; offset <= 7 - source.dayNumber; offset += 1) {
    const date = addLocalDays(source.date, offset);
    const occurrence = getTrainingBlockOccurrence(block, date);
    if (
      date >= startOfLocalDay(notBefore) &&
      occurrence?.weekNumber === source.weekNumber &&
      occurrence.day.type === "rest"
    ) {
      dates.push(date);
    }
  }
  return dates;
};

export const getMissedTrainingBlockOccurrences = (
  block: TrainingBlock,
  history: any[],
  today: number = Date.now(),
) => {
  if (block.status === "paused" || block.status === "disabled") return [];
  const todayStart = startOfLocalDay(today);
  const from = Math.max(
    block.startDate,
    addLocalDays(Number(block.acknowledgedThrough) || addLocalDays(block.startDate, -1), 1),
  );
  const completedKeys = new Set(
    (Array.isArray(history) ? history : [])
      .filter((workout: any) => String(workout?.trainingBlockId || "") === block.id)
      .map((workout: any) =>
        `${workout?.trainingBlockCycle ?? 0}:${workout?.trainingBlockWeek}:${workout?.trainingBlockDay}`,
      ),
  );
  const missed: TrainingBlockOccurrence[] = [];
  for (let date = from; date < todayStart; date = addLocalDays(date, 1)) {
    const occurrence = getTrainingBlockOccurrence(block, date);
    if (!occurrence || occurrence.day.type !== "template") continue;
    const identity = getTrainingBlockWorkoutContext(occurrence);
    const key = `${identity.cycleNumber}:${identity.weekNumber}:${identity.dayNumber}`;
    if (!completedKeys.has(key)) missed.push(occurrence);
  }
  return missed.slice(-14);
};

export const acknowledgeTrainingBlockThrough = (
  block: TrainingBlock,
  date: number,
) =>
  sanitizeTrainingBlock({
    ...block,
    acknowledgedThrough: startOfLocalDay(date),
    updatedAt: Date.now(),
  });

export const restartTrainingBlockToday = (block: TrainingBlock) => {
  const cleared = clearTrainingBlockPlannedValues(block);
  return sanitizeTrainingBlock({
    ...cleared,
    startDate: startOfLocalDay(Date.now()),
    status: "active",
    pauseState: null,
    scheduleOverrides: {},
    acknowledgedThrough: addLocalDays(Date.now(), -1),
    lastPreparedCycle: 0,
    updatedAt: Date.now(),
  });
};

export const updateTrainingBlockDay = (
  block: TrainingBlock,
  weekNumber: number,
  dayNumber: number,
  nextDay: TrainingBlockDay,
) => {
  const now = Date.now();
  return sanitizeTrainingBlock({
    ...block,
    weeks: block.weeks.map((week) =>
      week.weekNumber !== weekNumber
        ? week
        : {
            ...week,
            updatedAt: now,
            days: week.days.map((day) =>
              day.dayNumber === dayNumber
                ? normalizeTrainingBlockDay(
                    nextDay,
                    block.id,
                    weekNumber,
                    dayNumber,
                  )
                : day,
            ),
          },
    ),
    updatedAt: now,
  });
};

export const getTrainingBlockWorkoutContext = (
  occurrence: TrainingBlockOccurrence,
) => {
  const override = occurrence.block.scheduleOverrides?.[occurrence.dateKey];
  const weekNumber = override?.sourceWeekNumber || occurrence.weekNumber;
  const dayNumber = override?.sourceDayNumber || occurrence.dayNumber;
  const source = occurrence.block.weeks[weekNumber - 1];
  const label = source?.days[dayNumber - 1]?.label || occurrence.day.label;
  return ({
  blockId: occurrence.block.id,
  blockName: occurrence.block.name,
  weekNumber,
  dayNumber,
  cycleNumber: occurrence.cycleNumber,
  scheduledDate: occurrence.date,
  isDeload: source?.isDeload ?? occurrence.isDeload,
  unit: occurrence.block.unit,
  displayName: `W${weekNumber}D${dayNumber} · ${label}${source?.isDeload ? " · Deload" : ""}`,
});
};

export const hasCompletedBlockDay = (history: any[], blockId: string, cycle: number, week: number, day: number) =>
  history.some((workout) => workout?.trainingBlockId === blockId &&
    Number(workout.trainingBlockCycle ?? 0) === cycle &&
    Number(workout.trainingBlockWeek) === week && Number(workout.trainingBlockDay) === day);

export const blockDayIsGrey = (block: TrainingBlock, cycle: number, week: number, day: number, history: any[], now = Date.now()) => {
  const date = addLocalDays(block.startDate, cycle * block.weekCount * 7 + (week - 1) * 7 + day - 1);
  const originalDay = block.weeks.find((item) => item.weekNumber === week)?.days.find((item) => item.dayNumber === day);
  const override = block.scheduleOverrides?.[getLocalDateKey(date)];
  const restDay = originalDay?.type === "rest" && !override;
  const referenceDate = block.status === "paused" ? block.pauseState?.pausedAt || now : now;
  return date <
    (block.participationStartDate || Math.max(block.startDate, startOfLocalDay(block.createdAt))) ||
    (restDay && date < startOfLocalDay(referenceDate)) ||
    hasCompletedBlockDay(history, block.id, cycle, week, day);
};

export const undoBlockScheduleChange = (block: TrainingBlock, sourceDate: number) => {
  const key = getLocalDateKey(sourceDate);
  const overrides = { ...block.scheduleOverrides };
  delete overrides[key];
  Object.entries(overrides).forEach(([date, entry]) => {
    if (entry.sourceDate === key) delete overrides[date];
  });
  return sanitizeTrainingBlock({ ...block, scheduleOverrides: overrides, updatedAt: Date.now() });
};

const readTombstones = async (uid: string): Promise<DeletedTrainingBlockRecord[]> => {
  const raw = await AsyncStorage.getItem(trainingBlockTombstonesKey(uid));
  let parsed: any[] = [];
  try {
    parsed = raw ? JSON.parse(raw) : [];
  } catch {
    parsed = [];
  }
  const byId = new Map<string, DeletedTrainingBlockRecord>();
  (Array.isArray(parsed) ? parsed : []).forEach((item: any) => {
    const id = String(item?.id || "");
    if (!id) return;
    const record = { id, deletedAt: Number(item?.deletedAt) || Date.now() };
    const existing = byId.get(id);
    if (!existing || record.deletedAt > existing.deletedAt) byId.set(id, record);
  });
  return Array.from(byId.values())
    .sort((left, right) => right.deletedAt - left.deletedAt)
    .slice(0, 100);
};

const writeTombstones = async (
  uid: string,
  tombstones: DeletedTrainingBlockRecord[],
) => {
  await AsyncStorage.setItem(
    trainingBlockTombstonesKey(uid),
    JSON.stringify(
      tombstones
        .slice()
        .sort((left, right) => right.deletedAt - left.deletedAt)
        .slice(0, 100),
    ),
  );
};

export const loadTrainingBlocks = async (uid?: string | null) => {
  const resolvedUid = uid || auth.currentUser?.uid;
  if (!resolvedUid) return [];
  const [raw, tombstones] = await Promise.all([
    AsyncStorage.getItem(trainingBlocksStorageKey(resolvedUid)),
    readTombstones(resolvedUid),
  ]);
  try {
    const deletedIds = new Set(tombstones.map((record) => record.id));
    return sanitizeTrainingBlocks(raw ? JSON.parse(raw) : []).filter(
      (block) => !deletedIds.has(block.id),
    );
  } catch {
    return [];
  }
};

export const saveTrainingBlocksLocally = async (
  blocks: TrainingBlock[],
  uid?: string | null,
) => {
  const resolvedUid = uid || auth.currentUser?.uid;
  if (!resolvedUid) return [];
  return localWrite("blocks:" + resolvedUid, async () => {
    const tombstones = await readTombstones(resolvedUid);
    const deletedIds = new Set(tombstones.map((record) => record.id));
    const sanitized = sanitizeTrainingBlocks(blocks).filter(
      (block) => !deletedIds.has(block.id),
    );
    await AsyncStorage.setItem(
      trainingBlocksStorageKey(resolvedUid),
      JSON.stringify(sanitized),
    );
    return sanitized;
  });
};

const metadataForCloud = (block: TrainingBlock) => {
  const { weeks: _weeks, ...metadata } = block;
  return JSON.parse(JSON.stringify(metadata));
};

const writeTrainingBlockToCloud = async (uid: string, block: TrainingBlock) => {
  const tombstones = await readTombstones(uid);
  if (tombstones.some((record) => record.id === block.id)) return;
  const blockRef = doc(db, "users", uid, "trainingBlocks", block.id);
  const batch = writeBatch(db);
  batch.set(blockRef, metadataForCloud(block), { merge: false });
  block.weeks.forEach((week) => {
    batch.set(
      doc(blockRef, "weeks", String(week.weekNumber)),
      JSON.parse(JSON.stringify(week)),
      { merge: false },
    );
  });
  await batch.commit();
};

const queueTrainingBlockCloudWrite = (
  uid: string,
  block: TrainingBlock,
) => {
  const queueKey = `${uid}:${block.id}`;
  const previous = cloudWriteQueues.get(queueKey) || Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(() => writeTrainingBlockToCloud(uid, block))
    .finally(() => {
      if (cloudWriteQueues.get(queueKey) === next) {
        cloudWriteQueues.delete(queueKey);
      }
    });
  cloudWriteQueues.set(queueKey, next);
  return next;
};

const queueTrainingBlockCloudDelete = (
  uid: string,
  blockId: string,
  deletedAt: number,
) => {
  const queueKey = `${uid}:${blockId}`;
  const previous = cloudWriteQueues.get(queueKey) || Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(() =>
      setDoc(
        doc(db, "users", uid, "trainingBlocks", blockId),
        { id: blockId, deletedAt, updatedAt: deletedAt },
        { merge: false },
      ),
    )
    .finally(() => {
      if (cloudWriteQueues.get(queueKey) === next) {
        cloudWriteQueues.delete(queueKey);
      }
    });
  cloudWriteQueues.set(queueKey, next);
  return next;
};

const fetchTrainingBlocksFromCloud = async (uid: string) => {
  const snapshot = await getDocs(collection(db, "users", uid, "trainingBlocks"));
  const blocks: any[] = [];
  for (const blockDoc of snapshot.docs) {
    const metadata = blockDoc.data();
    if (metadata?.deletedAt) {
      blocks.push({ id: blockDoc.id, ...metadata, weeks: [] });
      continue;
    }
    const weeksSnapshot = await getDocs(collection(blockDoc.ref, "weeks"));
    blocks.push({
      id: blockDoc.id,
      ...metadata,
      weeks: weeksSnapshot.docs.map((weekDoc) => weekDoc.data()),
    });
  }
  return blocks;
};

export const syncTrainingBlocksWithCloud = async () => {
  const uid = auth.currentUser?.uid;
  if (!uid) return { synced: false, count: 0 };
  const storageKey = trainingBlocksStorageKey(uid);
  const [raw, localTombstones, cloudRaw] = await Promise.all([
    AsyncStorage.getItem(storageKey),
    readTombstones(uid),
    fetchTrainingBlocksFromCloud(uid),
  ]);
  const local = sanitizeTrainingBlocks(parseStoredList(raw));
  const tombstones = new Map<string, number>();
  localTombstones.forEach((record) => tombstones.set(record.id, record.deletedAt));
  cloudRaw.forEach((block) => {
    if (block?.deletedAt) {
      tombstones.set(
        String(block.id),
        Math.max(tombstones.get(String(block.id)) || 0, Number(block.deletedAt)),
      );
    }
  });
  const localMap = new Map(local.map((block) => [block.id, block]));
  const cloud = cloudRaw.filter((block) => !block?.deletedAt).map(sanitizeTrainingBlock);
  const cloudMap = new Map(cloud.map((block) => [block.id, block]));
  const ids = new Set([...localMap.keys(), ...cloudMap.keys()]);
  const merged: TrainingBlock[] = [];

  ids.forEach((id) => {
    const localBlock = localMap.get(id);
    const cloudBlock = cloudMap.get(id);
    const deletedAt = tombstones.get(id) || 0;
    if (deletedAt > 0) return;
    if (!localBlock) {
      if (cloudBlock) merged.push(cloudBlock);
      return;
    }
    if (!cloudBlock) {
      merged.push(localBlock);
      return;
    }
    const base = localBlock.updatedAt >= cloudBlock.updatedAt ? localBlock : cloudBlock;
    const weeks = Array.from({ length: base.weekCount }, (_, index) => {
      const weekNumber = index + 1;
      const localWeek = localBlock.weeks.find((week) => week.weekNumber === weekNumber);
      const cloudWeek = cloudBlock.weeks.find((week) => week.weekNumber === weekNumber);
      if (!localWeek) return cloudWeek;
      if (!cloudWeek) return localWeek;
      return localWeek.updatedAt >= cloudWeek.updatedAt ? localWeek : cloudWeek;
    }).filter(Boolean);
    merged.push(sanitizeTrainingBlock({ ...base, weeks }));
  });

  const nextTombstones = Array.from(tombstones.entries()).map(
    ([id, deletedAt]) => ({ id, deletedAt }),
  );
  const sanitized = await localWrite("blocks:" + uid, async () => {
    if (auth.currentUser?.uid !== uid || raw !== await AsyncStorage.getItem(storageKey) ||
        JSON.stringify(localTombstones) !== JSON.stringify(await readTombstones(uid))) {
      throw new Error("Training blocks changed during sync. Retry sync.");
    }
    const next = sanitizeTrainingBlocks(merged);
    await writeTombstones(uid, nextTombstones);
    await AsyncStorage.setItem(storageKey, JSON.stringify(next));
    return next;
  });
  await Promise.all([
    ...sanitized.map((block) => queueTrainingBlockCloudWrite(uid, block)),
    ...Array.from(tombstones.entries()).map(([id, deletedAt]) =>
      queueTrainingBlockCloudDelete(uid, id, deletedAt),
    ),
  ]);
  return { synced: true, count: sanitized.length, blocks: sanitized };
};

export const saveTrainingBlocks = async (
  blocks: TrainingBlock[],
  options: { sync?: boolean } = {},
) => {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const previous = await loadTrainingBlocks(uid);
  const sanitized = await saveTrainingBlocksLocally(blocks, uid);
  if (options.sync !== false) {
    const previousById = new Map(previous.map((block) => [block.id, block]));
    const changed = sanitized.filter((block) => {
      const oldBlock = previousById.get(block.id);
      return !oldBlock || JSON.stringify(oldBlock) !== JSON.stringify(block);
    });
    Promise.all(changed.map((block) => queueTrainingBlockCloudWrite(uid, block)))
      .catch((error) => console.log("Training block cloud sync delayed:", error));
  }
  return sanitized;
};

export const deleteTrainingBlock = async (blockId: string) => {
  const uid = auth.currentUser?.uid;
  if (!uid || !blockId) return [];
  const now = Date.now();
  const current = await loadTrainingBlocks(uid);
  const next = current.filter((block) => block.id !== blockId);
  await saveTrainingBlocksLocally(next, uid);
  const tombstones = await readTombstones(uid);
  const nextTombstones = [
    { id: blockId, deletedAt: now },
    ...tombstones.filter((item) => item.id !== blockId),
  ];
  await writeTombstones(uid, nextTombstones);
  queueTrainingBlockCloudDelete(uid, blockId, now).catch((error) =>
    console.log("Training block deletion sync delayed:", error),
  );
  return next;
};

export const restoreTrainingBlocksFromBackup = async (
  restoredBlocks: TrainingBlock[],
) => {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("You must be logged in to import training blocks.");
  const sanitized = sanitizeTrainingBlocks(restoredBlocks);
  const restoredIds = new Set(sanitized.map((block) => block.id));
  const tombstones = await readTombstones(uid);
  await writeTombstones(
    uid,
    tombstones.filter((record) => !restoredIds.has(record.id)),
  );
  const saved = await saveTrainingBlocksLocally(sanitized, uid);
  await Promise.all(saved.map((block) => queueTrainingBlockCloudWrite(uid, block)));
  return saved;
};

export const getCloudTrainingBlocksForRestore = async () => {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("You must be logged in to restore training blocks.");
  const [cloud, tombstones] = await Promise.all([
    fetchTrainingBlocksFromCloud(uid),
    readTombstones(uid),
  ]);
  const deletedAtById = new Map(
    tombstones.map((record) => [record.id, record.deletedAt]),
  );
  return sanitizeTrainingBlocks(
    cloud.filter(
      (block) =>
        !block?.deletedAt &&
        !deletedAtById.has(String(block?.id || "")),
    ),
  );
};

export const restoreTrainingBlocksFromCloud = async (
  restoredCloudBlocks?: TrainingBlock[],
) => {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("You must be logged in to restore training blocks.");
  const cloud = restoredCloudBlocks
    ? sanitizeTrainingBlocks(restoredCloudBlocks)
    : await getCloudTrainingBlocksForRestore();
  const current = await loadTrainingBlocks(uid);
  const cloudIds = new Set(cloud.map((block) => block.id));
  const removed = current.filter((block) => !cloudIds.has(block.id));
  if (removed.length > 0) {
    const now = Date.now();
    const tombstones = await readTombstones(uid);
    const byId = new Map(
      tombstones.map((record) => [record.id, record] as const),
    );
    removed.forEach((block) => {
      byId.set(block.id, { id: block.id, deletedAt: now });
    });
    await writeTombstones(uid, Array.from(byId.values()));
  }
  await saveTrainingBlocksLocally(cloud, uid);
  return cloud;
};

export const prepareTrainingBlocksForToday = async (
  blocks: TrainingBlock[],
  value: number = Date.now(),
) => {
  const today = startOfLocalDay(value);
  let changed = false;
  let activatedStartDate = 0;
  let resumedBlockId: string | null = null;
  let next = sanitizeTrainingBlocks(blocks).map((block) => {
    if (
      block.status === "active" &&
      !block.repeat &&
      today >= addLocalDays(block.startDate, block.weekCount * 7)
    ) {
      changed = true;
      return sanitizeTrainingBlock({
        ...block,
        status: "disabled",
        updatedAt: Date.now(),
      });
    }
    if (block.status === "scheduled" && block.startDate <= today) {
      changed = true;
      if (
        !block.repeat &&
        today >= addLocalDays(block.startDate, block.weekCount * 7)
      ) {
        return sanitizeTrainingBlock({
          ...block,
          status: "disabled",
          updatedAt: Date.now(),
        });
      }
      activatedStartDate = Math.max(activatedStartDate, block.startDate);
      block = sanitizeTrainingBlock({ ...block, status: "active", updatedAt: Date.now() });
    }
    if (
      block.status === "paused" &&
      block.pauseState?.resumeDate &&
      block.pauseState.resumeDate <= today
    ) {
      changed = true;
      block = resumeTrainingBlock(
        block,
        block.pauseState.weekNumber,
        block.pauseState.dayNumber,
        block.pauseState.resumeDate,
        value,
      );
      resumedBlockId = block.id;
    }
    const occurrence = getTrainingBlockOccurrence(block, today);
    if (
      occurrence &&
      occurrence.cycleNumber > (block.lastPreparedCycle || 0)
    ) {
      changed = true;
      const cleared = clearTrainingBlockPlannedValues(block);
      block = sanitizeTrainingBlock({
        ...cleared,
        lastPreparedCycle: occurrence.cycleNumber,
        updatedAt: Date.now(),
      });
    }
    return block;
  });
  if (activatedStartDate > 0) {
    next = next.map((block) => {
      if (
        block.status === "active" &&
        block.startDate < activatedStartDate
      ) {
        changed = true;
        return sanitizeTrainingBlock({
          ...block,
          status: "disabled",
          updatedAt: Date.now(),
        });
      }
      return block;
    });
  }
  const activeBlocks = next
    .filter((block) => block.status === "active")
    .sort(
      (left, right) =>
        right.startDate - left.startDate ||
        right.createdAt - left.createdAt ||
        right.updatedAt - left.updatedAt,
    );
  const activeWinnerId = resumedBlockId || activeBlocks[0]?.id;
  if (activeWinnerId) {
    next = next.map((block) => {
      if ((block.status !== "active" && block.status !== "paused") || block.id === activeWinnerId ||
        (block.status === "paused" && (block.pauseState?.resumeDate || 0) > today)) return block;
      changed = true;
      return sanitizeTrainingBlock({
        ...block,
        status: "disabled",
        updatedAt: Date.now(),
      });
    });
  }
  if (changed) await saveTrainingBlocks(next);
  return next;
};

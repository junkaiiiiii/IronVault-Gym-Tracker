#!/usr/bin/env node

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const projectRoot = path.resolve(__dirname, "..");

const asyncStorageMemory = new Map();
const asyncStorageMock = {
  getItem: async (key) => asyncStorageMemory.get(key) ?? null,
  setItem: async (key, value) => {
    asyncStorageMemory.set(key, String(value));
  },
  removeItem: async (key) => {
    asyncStorageMemory.delete(key);
  },
  multiGet: async (keys) => keys.map((key) => [key, asyncStorageMemory.get(key) ?? null]),
  multiSet: async (pairs) => {
    pairs.forEach(([key, value]) => asyncStorageMemory.set(key, String(value)));
  },
  multiRemove: async (keys) => {
    keys.forEach((key) => asyncStorageMemory.delete(key));
  },
  getAllKeys: async () => Array.from(asyncStorageMemory.keys()),
};

const firebaseFirestoreMock = {
  doc: (...args) => ({ type: "doc", args }),
  collection: (...args) => ({ type: "collection", args }),
  query: (...args) => ({ type: "query", args }),
  orderBy: (...args) => ({ type: "orderBy", args }),
  getDoc: async () => ({ exists: () => false, data: () => ({}) }),
  getDocs: async () => ({ docs: [], empty: true }),
  setDoc: async () => undefined,
  writeBatch: () => ({
    set: () => undefined,
    commit: async () => undefined,
  }),
};

const originalLoad = Module._load;
const testAuth = { currentUser: null };
Module._load = function loadWithMocks(request, parent, isMain) {
  if (request === "@react-native-async-storage/async-storage") {
    return { __esModule: true, default: asyncStorageMock };
  }
  if (request === "expo-crypto") {
    return {
      CryptoDigestAlgorithm: { SHA256: "SHA-256" },
      digestStringAsync: async (_algorithm, value) =>
        crypto.createHash("sha256").update(String(value)).digest("hex"),
    };
  }
  if (request === "firebase/firestore") return firebaseFirestoreMock;
  if (request === "../config/firebaseConfig" || request.endsWith("/config/firebaseConfig")) {
    return { auth: testAuth, db: {} };
  }
  return originalLoad.call(this, request, parent, isMain);
};

require.extensions[".ts"] = function compileTypeScript(module, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      jsx: ts.JsxEmit.React,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

const fromRoot = (relativePath) => path.join(projectRoot, relativePath);

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("1.0.6 retries finish once, queues overlapping edits and refuses corrupt history", async () => {
  const { commitWorkout } = require(fromRoot("src/utils/localWrites.ts"));
  const { changeWorkoutHistory } = require(fromRoot("src/utils/firebaseSync.ts"));
  const key = "@workout_history_synthetic";
  testAuth.currentUser = { uid: "synthetic" };
  try {
    const finish = id => changeWorkoutHistory("synthetic", rows => commitWorkout(rows, { id, startedAt: 123 }, false));
    await Promise.all([finish("1"), finish("2"), finish("1")]);
    assert.deepEqual(JSON.parse(asyncStorageMemory.get(key)).map(item => item.id), ["1", "2"]);
    asyncStorageMemory.set(key, "{broken");
    await assert.rejects(finish("3"));
    assert.equal(asyncStorageMemory.get(key), "{broken");
  } finally { testAuth.currentUser = null; asyncStorageMemory.delete(key); }
});

test("1.0.6 account switching and mid-sync deletion reject stale cloud results", async () => {
  const sync = require(fromRoot("src/utils/firebaseSync.ts"));
  const key = "@workout_history_synthetic";
  const originalGet = firebaseFirestoreMock.getDocs;
  const originalBatch = firebaseFirestoreMock.writeBatch;
  let writes = 0;
  firebaseFirestoreMock.writeBatch = () => { writes++; return originalBatch(); };
  try {
    for (const switching of [true, false]) {
      testAuth.currentUser = { uid: "synthetic" };
      const row = { id: "123", workoutName: "Test", fullWorkoutData: [], volume: 0, date: "Today" };
      asyncStorageMemory.set(key, JSON.stringify([row]));
      firebaseFirestoreMock.getDocs = async () => {
        if (switching) testAuth.currentUser = { uid: "different" };
        else asyncStorageMemory.set(key, "[]");
        return { docs: [{ data: () => row }] };
      };
      await assert.rejects(sync.syncWorkoutHistoryWithCloud(), /changed/);
      assert.equal(writes, 0);
      if (!switching) assert.equal(asyncStorageMemory.get(key), "[]");
    }
    firebaseFirestoreMock.getDocs = async () => { throw new Error("offline"); };
    await assert.rejects(sync.fetchWorkoutsFromCloud(), /offline/);
  } finally {
    firebaseFirestoreMock.getDocs = originalGet;
    firebaseFirestoreMock.writeBatch = originalBatch;
    testAuth.currentUser = null;
    for (const name of asyncStorageMemory.keys()) if (name.includes("synthetic")) asyncStorageMemory.delete(name);
  }
});

test("1.0.6 a training block edit during cloud fetch survives sync", async () => {
  const blocks = require(fromRoot("src/utils/trainingBlocks.ts"));
  const originalGet = firebaseFirestoreMock.getDocs;
  testAuth.currentUser = { uid: "synthetic" };
  try {
    await blocks.saveTrainingBlocksLocally([], "synthetic");
    const key = [...asyncStorageMemory.keys()].find(name => name.includes("synthetic") && asyncStorageMemory.get(name) === "[]");
    assert.ok(key);
    const edited = JSON.stringify([{ id: "new", name: "Week 4 D2" }]);
    firebaseFirestoreMock.getDocs = async () => {
      asyncStorageMemory.set(key, edited);
      return { docs: [] };
    };
    await assert.rejects(blocks.syncTrainingBlocksWithCloud(), /changed/);
    assert.equal(asyncStorageMemory.get(key), edited);
  } finally {
    firebaseFirestoreMock.getDocs = originalGet;
    testAuth.currentUser = null;
    for (const name of asyncStorageMemory.keys()) if (name.includes("synthetic")) asyncStorageMemory.delete(name);
  }
});

test("1.0.6 PRs compare units, isolate machines, and invalidate stale milestones", () => {
  const { detectWorkoutPRs, createHistoricalWorkoutPRLookup, calculateEstimated1RM } = require(fromRoot("src/utils/performance.ts"));
  const { calculate1RM } = require(fromRoot("src/utils/helpers.ts"));
  const lift = (weight, equipment = "Barbell", equipmentTag = "") => ({
    name: "Press", equipment, equipmentTag, sets: [{ completed: true, weight, reps: 5 }],
  });
  const old = { id: "100", gymId: "A", isKg: false, fullWorkoutData: [lift(200)] };
  assert.ok(detectWorkoutPRs([lift(100)], [old], { isKg: true, gymId: "B" }).some(pr => pr.type === "BEST_WEIGHT"));
  assert.equal(detectWorkoutPRs([lift(80)], [old], { isKg: true }).length, 0);
  const machine = { ...old, fullWorkoutData: [lift(200, "Machine", "Brand")] };
  assert.equal(detectWorkoutPRs([lift(120, "Machine", "Brand")], [machine], { gymId: "B" }).length, 0);
  assert.equal(detectWorkoutPRs([lift(120, "Machine", "Other")], [machine], { gymId: "A" }).length, 0);
  const later = { ...old, id: "200", prs: [{ type: "BEST_WEIGHT" }], fullWorkoutData: [lift(180)] };
  assert.deepEqual(createHistoricalWorkoutPRLookup([old, later])(later), []);
  assert.equal(calculateEstimated1RM(100, 1), 100);
  assert.equal(calculateEstimated1RM(100, 5), calculate1RM("100", "5"));
});

test("block exercise changes preserve future plans and isolate replacements", () => {
  const { applyBlockExerciseChanges, hasBlockExerciseChanges, sameBlockExercise } = require(fromRoot("src/utils/blockExerciseChanges.ts"));
  const ex = (id, name, weight) => ({ id, name, sets: [{ isWarmup: false, plannedWeight: weight }, { isWarmup: false, plannedWeight: weight }] });
  const before = [ex("a", "Bench", "60"), ex("b", "Row", "50"), ex("c", "Curl", "20")];
  const after = [before[0], ex("b", "Pulldown", "80"), ex("d", "Fly", "30")];
  const future = [ex("a", "Bench", "75"), before[1], before[2], ex("extra", "Leg Press", "100")];
  const original = JSON.stringify(future);
  const result = applyBlockExerciseChanges(before, after, future, true);
  assert.equal(result[0].sets[0].plannedWeight, "75");
  assert.equal(result[0].sets.length, 2);
  assert.equal(result[1].name, "Pulldown");
  assert.equal(result[1].sets.length, 1);
  assert.equal(result[1].sets[0].plannedWeight, undefined);
  assert.ok(!result.some(item => item.id === "c"));
  assert.ok(result.some(item => item.id === "extra"));
  assert.equal(result.find(item => item.id === "d").sets[0].plannedWeight, undefined);
  assert.equal(JSON.stringify(future), original);
  assert.equal(hasBlockExerciseChanges(before, after), true);
  assert.equal(hasBlockExerciseChanges(before, [ex("a", "Bench", "90"), before[1], before[2]]), false);
  assert.equal(sameBlockExercise(before[1], after[1]), false);
  const customFuture = [ex("b", "Custom Row", "90")];
  assert.equal(applyBlockExerciseChanges(before, after, customFuture)[0].name, "Custom Row");
});

test("personal best history finds old sources, respects units, and excludes warmups", () => {
  const { annotateHistoryPersonalBests } = require(fromRoot("src/utils/historyPersonalBests.ts"));
  const session = (id, weight, reps, extra = {}) => ({ id, isKg: true, sets: [{ completed: true, weight: String(weight), reps: String(reps) }], ...extra });
  const input = [session("recent", 50, 3), session("old", 75, 4), session("lb", 100, 3, { isKg: false }), session("warmup", 200, 1, { sets: [{ weight: "200", reps: "1", completed: true, isWarmup: true }] })];
  const original = JSON.stringify(input);
  const result = annotateHistoryPersonalBests(input);
  assert.deepEqual(result[0].sets[0].recordLabels, []);
  assert.ok(result[1].sets[0].recordLabels.includes("Heaviest set"));
  assert.ok(result[1].sets[0].recordLabels.includes("3+ reps"));
  assert.ok(result[1].sets[0].recordLabels.includes("Estimated 1RM"));
  assert.deepEqual(result[2].sets[0].recordLabels, []);
  assert.deepEqual(result[3].sets[0].recordLabels, []);
  assert.equal(JSON.stringify(input), original);
  input[1].sets[0].weight = "40";
  assert.ok(annotateHistoryPersonalBests(input)[0].sets[0].recordLabels.includes("Heaviest set"));
  assert.ok(annotateHistoryPersonalBests([input[2]])[0].sets[0].recordLabels.includes("Heaviest set"));
  assert.deepEqual(annotateHistoryPersonalBests([]), []);
});

test("rep records count at least the target reps and consolidate improved thresholds", () => {
  const { buildRepThresholdRecords, detectWorkoutPRs } = require(fromRoot("src/utils/performance.ts"));
  const sets = [{ weight: 70, reps: 3 }, { weight: 75, reps: 4 }];
  const records = buildRepThresholdRecords(sets, set => set.reps, set => set.weight);
  assert.equal(records.find(record => record.target === 3).item, sets[1]);
  assert.equal(records.some(record => record.target === 5), false);
  const exercise = (weight, reps) => ({ name: "Bench Press", sets: [{ weight: String(weight), reps: String(reps), completed: true }] });
  const previous = [{ id: "1", fullWorkoutData: [exercise(70, 3)] }];
  const improved = detectWorkoutPRs([exercise(75, 4)], previous).filter(pr => pr.type === "REP_MAX");
  assert.equal(improved.length, 1);
  assert.equal(improved[0].label, "Best for 3+ reps");
  assert.equal(improved[0].reps, 4);
  const next = [...previous, { id: "2", fullWorkoutData: [exercise(75, 4)] }];
  assert.equal(detectWorkoutPRs([exercise(75, 3)], next).filter(pr => pr.type === "REP_MAX").length, 0);
  const multiple = detectWorkoutPRs([exercise(80, 12)], next).filter(pr => pr.type === "REP_MAX");
  assert.equal(multiple.length, 1);
  assert.equal(multiple[0].label, "Best for 3+, 5+, 8+, 10+, 12+ reps");
});

test("history correction targets the original set and preserves session metadata", () => {
  const { correctHistorySet } = require(fromRoot("src/utils/historySetCorrection.ts"));
  const { buildBestHistoricalSetPositionHints } = require(fromRoot("src/utils/setHistoryHints.ts"));
  const { mergeWorkoutHistories } = require(fromRoot("src/utils/firebaseSync.ts"));
  const set = { id: "right", weight: "20", repsL: "5", repsR: "2", completed: true, rpe: "8" };
  const exercise = { name: "Single Arm Curl", is_unilateral: true, sets: [{ ...set, id: "warmup", isWarmup: true, weight: "10" }, set] };
  const workout = { id: "100", date: "Today", isKg: false, gymId: "gym", workoutName: "Renamed block workout", trainingBlockId: "block", trainingBlockWeek: 2, trainingBlockDay: 4, fullWorkoutData: [exercise] };
  const before = JSON.stringify(workout);
  const hint = buildBestHistoricalSetPositionHints(exercise, [workout], false, "gym", true).working[0];
  assert.equal(hint.source.setIndex, 1);
  const result = correctHistorySet([workout], hint.source, { ...set, repsR: "5" });
  assert.equal(JSON.stringify(workout), before);
  assert.equal(result.updated.fullWorkoutData[0].sets[0].repsR, "2");
  assert.equal(result.updated.fullWorkoutData[0].sets[1].repsR, "5");
  assert.equal(result.updated.fullWorkoutData[0].sets[1].rpe, "8");
  assert.equal(result.updated.volume, 200);
  assert.equal(result.updated.trainingBlockDay, 4);
  assert.equal(result.updated.isKg, false);
  assert.equal(mergeWorkoutHistories([result.updated], [workout])[0].volume, 200);
  assert.throws(() => correctHistorySet(result.history, hint.source, set), /changed/);
  assert.throws(() => correctHistorySet([workout], hint.source, { ...set, repsR: "0" }), /valid/);
  assert.throws(() => correctHistorySet([workout], hint.source, { ...set, weight: "1501" }), /valid/);
  assert.throws(() => correctHistorySet([workout], hint.source, { ...set, repsL: "2.5" }), /valid/);
  assert.throws(() => correctHistorySet([], hint.source, set), /changed/);
  assert.equal(correctHistorySet([workout], hint.source, { ...set, rpe: null }).updated.fullWorkoutData[0].sets[1].rpe, "");
  assert.throws(() => correctHistorySet([workout], hint.source, { ...set, rpe: "8.2" }), /RPE/);
});

test("lazy history PR lookup matches existing calculations and caches per snapshot", () => {
  const { createHistoricalWorkoutPRLookup, buildHistoricalWorkoutPRMap } = require(fromRoot("src/utils/performance.ts"));
  const workouts = [1, 2, 3].map((id) => ({ id: String(id), fullWorkoutData: [{ name: "Bench Press", sets: [{ weight: String(50 + id * 5), reps: "5", completed: true }] }] }));
  const lookup = createHistoricalWorkoutPRLookup(workouts);
  const expected = buildHistoricalWorkoutPRMap(workouts);
  const withoutGeneratedIds = (records) => records.map(({ id, ...record }) => record);
  workouts.forEach((workout) => assert.deepEqual(withoutGeneratedIds(lookup(workout)), withoutGeneratedIds(expected[workout.id])));
  assert.equal(lookup(workouts[2]), lookup(workouts[2]));
});

test("native date defaults respect local calendar boundaries and do not alter inputs", () => {
  const { localDayDate, pickerInitialDate } = require(fromRoot("src/utils/dateSelection.ts"));
  const date = new Date(2028, 1, 28, 23, 55);
  const nextDay = localDayDate(date.getTime(), 1);
  assert.equal(nextDay.getFullYear(), 2028);
  assert.equal(nextDay.getMonth(), 1);
  assert.equal(nextDay.getDate(), 29);
  assert.equal(nextDay.getHours(), 0);
  assert.equal(date.getDate(), 28);
  assert.equal(pickerInitialDate(date, "date", nextDay).getTime(), nextDay.getTime());
  assert.equal(pickerInitialDate(new Date(2028, 2, 5), "date", undefined, nextDay).getTime(), nextDay.getTime());
  assert.equal(pickerInitialDate(date, "time", nextDay).getHours(), 23);
  const dstNext = localDayDate(new Date(2026, 2, 8, 12).getTime(), 1);
  assert.equal(dstNext.getDate(), 9);
  assert.equal(dstNext.getHours(), 0);
});

test("block backdating bounds use complete Monday weeks", () => {
  const { earliestBlockStartDate } = require(fromRoot("src/utils/dateSelection.ts"));
  const now = new Date(2026, 9, 1, 12).getTime();
  assert.equal(earliestBlockStartDate(4, now).getTime(), new Date(2026, 8, 7).getTime());
  assert.equal(earliestBlockStartDate(8, now).getTime(), new Date(2026, 7, 10).getTime());
  assert.equal(earliestBlockStartDate(4, new Date(2026, 9, 4).getTime()).getTime(), new Date(2026, 8, 7).getTime());
  assert.equal(earliestBlockStartDate(4, new Date(2026, 9, 5).getTime()).getTime(), new Date(2026, 8, 14).getTime());
});

test("elapsed rest days dim without marking unfinished workouts complete", () => {
  const { createTrainingBlock, blockDayIsGrey, addLocalDays, startOfLocalDay } = require(fromRoot("src/utils/trainingBlocks.ts"));
  const start = startOfLocalDay();
  const block = createTrainingBlock({ name: "Rest", startDate: start, weekCount: 4, sourceDays: [], templates: [], unit: "KG", deloadWeeks: [], repeat: true });
  assert.equal(blockDayIsGrey(block, 0, 1, 1, [], addLocalDays(start, 1)), true);
  assert.equal(blockDayIsGrey(block, 0, 1, 2, [], addLocalDays(start, 1)), false);
  assert.equal(blockDayIsGrey(block, 1, 1, 1, [], addLocalDays(start, 28)), false);
  block.weeks[0].days[0].type = "template";
  assert.equal(blockDayIsGrey(block, 0, 1, 1, [], addLocalDays(start, 2)), false);
});

test("local snapshot cache reuses normalization without stale or shared mutable data", () => {
  const { createLocalSnapshotCache } = require(fromRoot("src/utils/localSnapshotCache.ts"));
  let calls = 0;
  const read = createLocalSnapshotCache(raw => { calls++; return JSON.parse(raw || "[]"); });
  const raw = '[{"id":"one","sets":[{"weight":60}]}]';
  const first = read("user-a", raw);
  first[0].sets[0].weight = 99;
  assert.equal(read("user-a", raw)[0].sets[0].weight, 60);
  assert.equal(calls, 1);
  assert.deepEqual(read("user-a", "[]"), []);
  assert.equal(calls, 2);
  assert.equal(read("user-b", raw)[0].id, "one");
  assert.equal(calls, 3);
  assert.deepEqual(read("user-b", null), []);
  assert.equal(calls, 4);
});

test("block completion uses session identity, and skip/move undo restores plans", () => {
  const { createTrainingBlock, blockDayIsGrey, getTrainingBlockOccurrence, getTrainingBlockWorkoutContext,
    skipTrainingBlockOccurrence, rescheduleOccurrenceToRestDay, undoBlockScheduleChange, addLocalDays, startOfLocalDay } = require(fromRoot("src/utils/trainingBlocks.ts"));
  const start = startOfLocalDay();
  const block = createTrainingBlock({ name: "Completion", startDate: start, weekCount: 4, sourceDays: [{ dayNumber: 4, type: "template", templateId: "t" }],
    templates: [{ id: "t", name: "Upper", exercises: [{ id: "e", name: "Bench", sets: [{ plannedWeight: "60", isWarmup: false }] }] }], unit: "KG", deloadWeeks: [], repeat: true });
  block.participationStartDate = addLocalDays(start, 7);
  assert.equal(blockDayIsGrey(block, 0, 1, 4, []), true);
  assert.equal(blockDayIsGrey(block, 0, 2, 4, []), false);
  const history = [{ trainingBlockId: block.id, trainingBlockCycle: 0, trainingBlockWeek: 2, trainingBlockDay: 4 }];
  assert.equal(blockDayIsGrey(block, 0, 2, 4, history), true);
  assert.equal(blockDayIsGrey(block, 0, 2, 7, history), false);
  assert.equal(blockDayIsGrey(block, 1, 2, 4, history), false);
  assert.equal(blockDayIsGrey(block, 0, 2, 4, []), false);
  const source = addLocalDays(start, 10), target = addLocalDays(start, 13);
  const moved = rescheduleOccurrenceToRestDay(block, source, target);
  const identity = getTrainingBlockWorkoutContext(getTrainingBlockOccurrence(moved, target));
  assert.equal(identity.weekNumber, 2);
  assert.equal(identity.dayNumber, 4);
  assert.ok(identity.displayName.startsWith("W2D4"));
  const undone = undoBlockScheduleChange(moved, source);
  assert.equal(getTrainingBlockOccurrence(undone, source).day.type, "template");
  assert.equal(getTrainingBlockOccurrence(undone, target).day.type, "rest");
  assert.deepEqual(undone.weeks, block.weeks);
  const skipped = skipTrainingBlockOccurrence(block, source);
  assert.equal(getTrainingBlockOccurrence(skipped, source).day.type, "rest");
  assert.equal(getTrainingBlockOccurrence(undoBlockScheduleChange(skipped, source), source).day.type, "template");
});

test("past block day shading follows calendar position and resets each cycle", () => {
  const { createTrainingBlock, isTrainingBlockDayPast, addLocalDays, startOfLocalDay } = require(fromRoot("src/utils/trainingBlocks.ts"));
  const start = startOfLocalDay();
  const block = createTrainingBlock({ name: "Shading", startDate: start, weekCount: 4, sourceDays: [], templates: [], unit: "KG", deloadWeeks: [], repeat: true });
  const now = addLocalDays(start, 9);
  assert.equal(isTrainingBlockDayPast(block, 1, 7, now), true);
  assert.equal(isTrainingBlockDayPast(block, 2, 2, now), true);
  assert.equal(isTrainingBlockDayPast(block, 2, 3, now), false);
  assert.equal(isTrainingBlockDayPast(block, 3, 1, now), false);
  assert.equal(isTrainingBlockDayPast(block, 1, 1, addLocalDays(start, 28)), false);
  assert.equal(isTrainingBlockDayPast(block, 4, 7, addLocalDays(start, 28)), false);
  assert.equal(isTrainingBlockDayPast(block, 1, 1, addLocalDays(start, -1)), false);
  const paused = { ...block, status: "paused", pauseState: { weekNumber: 2, dayNumber: 3 } };
  assert.equal(isTrainingBlockDayPast(paused, 2, 2, addLocalDays(start, 40)), true);
  assert.equal(isTrainingBlockDayPast(paused, 2, 3, addLocalDays(start, 40)), false);
});

test("planned weight indicators count only explicit working-set plans", () => {
  const { countPlannedWeights } = require(fromRoot("src/utils/trainingBlocks.ts"));
  const day = { type: "template", template: { exercises: [{ sets: [
    { plannedWeight: "60" }, { plannedWeight: "0" }, { weight: "80" },
    { plannedWeight: "" }, { plannedWeight: " " }, { plannedReps: "8" },
    { targetRpe: "8" }, { plannedWeight: "50", isWarmup: true },
  ] }] } };
  assert.equal(countPlannedWeights(day), 2);
  assert.equal(countPlannedWeights({ ...day, type: "rest" }), 0);
  assert.equal(countPlannedWeights({ type: "template", template: null }), 0);
  day.template.exercises[0].sets = [];
  assert.equal(countPlannedWeights(day), 0);
});

test("backdated blocks acknowledge pre-creation days and only one block stays active", async () => {
  const { createTrainingBlock, addLocalDays, startOfLocalDay, prepareTrainingBlocksForToday } = require(fromRoot("src/utils/trainingBlocks.ts"));
  const today = startOfLocalDay();
  const block = createTrainingBlock({ name: "Current", startDate: addLocalDays(today, -7), weekCount: 4, sourceDays: [], templates: [], unit: "KG", deloadWeeks: [], repeat: true });
  assert.equal(block.acknowledgedThrough, addLocalDays(today, -1));
  const old = { ...block, id: "old", startDate: addLocalDays(today, -14), status: "active" };
  const paused = { ...old, id: "paused", status: "paused" };
  const future = { ...block, id: "future", startDate: addLocalDays(today, 7), status: "scheduled" };
  const result = await prepareTrainingBlocksForToday([old, block, paused, future], today);
  assert.equal(result.find(item => item.id === block.id).status, "active");
  assert.equal(result.find(item => item.id === "old").status, "disabled");
  assert.equal(result.find(item => item.id === "paused").status, "disabled");
  assert.equal(result.find(item => item.id === "future").status, "scheduled");
});

test("future block resumption preserves current block until the handover", async () => {
  const { createTrainingBlock, resumeTrainingBlock, prepareTrainingBlocksForToday, addLocalDays, startOfLocalDay } = require(fromRoot("src/utils/trainingBlocks.ts"));
  const today = startOfLocalDay();
  const current = createTrainingBlock({ name: "Current", startDate: today, weekCount: 4, sourceDays: [], templates: [], unit: "KG", deloadWeeks: [], repeat: true });
  const date = addLocalDays(today, 7);
  const future = resumeTrainingBlock({ ...current, id: "future", status: "disabled" }, 3, 1, date);
  const before = await prepareTrainingBlocksForToday([current, future], today);
  assert.equal(before.find(block => block.id === current.id).status, "active");
  assert.equal(before.find(block => block.id === "future").status, "paused");
  const after = await prepareTrainingBlocksForToday(before, date);
  assert.equal(after.find(block => block.id === current.id).status, "disabled");
  assert.equal(after.find(block => block.id === "future").status, "active");
});

test("guide has concise unique tasks and searchable everyday terms", () => {
  const { guideTopics, searchGuide } = require(fromRoot("src/constants/guideContent.ts"));
  assert.equal(guideTopics.length, 8);
  const ids = new Set();
  for (const topic of guideTopics) {
    assert.ok(topic.tasks.length);
    for (const task of topic.tasks) {
      assert.ok(!ids.has(task.id), `Duplicate guide task: ${task.id}`);
      ids.add(task.id);
      assert.ok(task.path && task.question);
      assert.ok(task.steps.length >= 2 && task.steps.length <= 4);
    }
  }
  for (const [query, expectedId] of [
    ["create folder", "folder"], ["GYM", "gym"], ["rest timer", "tools"],
    ["grey weight", "prefill"], ["backup", "backup"], ["rpe optional", "rpe"],
    ["delete template", "folder-delete"], ["password", "account"],
  ]) assert.ok(searchGuide(query).some(result => result.task.id === expectedId), query);
  assert.deepEqual(searchGuide("   "), []);
  assert.deepEqual(searchGuide("xyz-not-a-feature-987"), []);
});

test("limits sanitize and clamp user input", () => {
  const {
    LIMITS,
    MAX_WORKOUT_DURATION_SECONDS,
    clampRestSeconds,
    clampWorkoutDurationSeconds,
    cleanLimitedText,
    limitText,
    sanitizeRepsInput,
    sanitizeSetWeightInput,
  } = require(fromRoot("src/constants/limits.ts"));

  assert.equal(sanitizeSetWeightInput("12,345kg"), "12.34");
  assert.equal(sanitizeSetWeightInput("1500.999"), String(LIMITS.setWeightMax));
  assert.equal(sanitizeSetWeightInput("1501", "150"), "150");
  assert.equal(sanitizeSetWeightInput("1500.1", "1500."), "1500.");
  assert.equal(sanitizeSetWeightInput("."), "0.");
  assert.equal(sanitizeRepsInput("120 reps"), String(LIMITS.repsMax));
  assert.equal(sanitizeRepsInput("9a"), "9");
  assert.equal(clampRestSeconds(1), LIMITS.restSecondsMin);
  assert.equal(clampRestSeconds(999), LIMITS.restSecondsMax);
  assert.equal(clampWorkoutDurationSeconds(999999), MAX_WORKOUT_DURATION_SECONDS);
  assert.equal(limitText("abcdef", 3), "abc");
  assert.equal(cleanLimitedText("  hello  ", 20), "hello");
});

test("set completion never requires RPE", () => {
  const { hasValidSetInputs, isValidCompletedSet } = require(
    fromRoot("src/utils/setCompletion.ts"),
  );

  const bilateral = { is_unilateral: false };
  const unilateral = { is_unilateral: true };

  assert.equal(
    hasValidSetInputs(bilateral, { weight: "100", reps: "5", rpe: "" }),
    true,
  );
  assert.equal(
    isValidCompletedSet(bilateral, {
      weight: "100",
      reps: "5",
      rpe: "",
      completed: true,
    }),
    true,
  );
  assert.equal(
    isValidCompletedSet(bilateral, {
      weight: "60",
      reps: "5",
      rpe: "",
      isWarmup: true,
      completed: true,
    }),
    true,
  );
  assert.equal(
    hasValidSetInputs(unilateral, {
      weight: "25",
      repsL: "8",
      repsR: "8",
      rpe: "",
    }),
    true,
  );
  assert.equal(
    isValidCompletedSet(bilateral, {
      weight: "100",
      reps: "5",
      rpe: "",
      completed: false,
    }),
    false,
  );
});

test("template review treats Default and Normal as the same default variant", () => {
  const {
    getTemplateVariantForStorage,
    getTemplateVariantLabel,
    normalizeTemplateVariantForComparison,
    resolveWorkoutTemplateVariantForStorage,
  } = require(
    fromRoot("src/utils/templateChanges.ts"),
  );

  assert.equal(normalizeTemplateVariantForComparison(undefined), "");
  assert.equal(normalizeTemplateVariantForComparison(""), "");
  assert.equal(normalizeTemplateVariantForComparison("Normal"), "");
  assert.equal(normalizeTemplateVariantForComparison(" normal "), "");
  assert.equal(normalizeTemplateVariantForComparison("Paused"), "Paused");
  assert.notEqual(
    normalizeTemplateVariantForComparison("Paused"),
    normalizeTemplateVariantForComparison("Normal"),
  );
  assert.equal(getTemplateVariantForStorage("Normal", false), undefined);
  assert.equal(getTemplateVariantForStorage(undefined, true), "Normal");
  assert.equal(getTemplateVariantForStorage("Paused", true), "Paused");
  assert.equal(getTemplateVariantLabel("Normal", false), "");
  assert.equal(getTemplateVariantLabel(undefined, true), "Normal");
  assert.equal(getTemplateVariantLabel("Paused", true), "Paused");
  assert.equal(
    resolveWorkoutTemplateVariantForStorage("Tempo", "Paused", true),
    "Tempo",
  );
  assert.equal(
    resolveWorkoutTemplateVariantForStorage("Normal", "Paused", true),
    "Normal",
  );
});

test("remote exercise data strips undeclared fields", () => {
  const { sanitizeRemoteExercises } = require(fromRoot("src/utils/helpers.ts"));
  const [exercise] = sanitizeRemoteExercises([
    {
      id: "remote-1",
      name: "Cable Curl",
      muscle: "Arms",
      equipment: "Cable",
      is_unilateral: false,
      is_custom: true,
      createdByUser: true,
      sets: [{ weight: 999, reps: 999 }],
      gymReplacements: { attacker: "Injected Exercise" },
    },
  ]);

  assert.equal(exercise.name, "Cable Curl");
  assert.equal(exercise.is_custom, undefined);
  assert.equal(exercise.createdByUser, undefined);
  assert.equal(exercise.sets, undefined);
  assert.equal(exercise.gymReplacements, undefined);
});

test("RPE input accepts half steps and preserves historical tracking", () => {
  const {
    chooseHeaviestRpeSet,
    formatRpeValue,
    parseRpeValue,
    sanitizeRpeInput,
    workoutUsesRpeTracking,
  } = require(fromRoot("src/utils/rpe.ts"));

  assert.equal(sanitizeRpeInput("7.5", "7"), "7.5");
  assert.equal(sanitizeRpeInput("7.3", "7."), "7.");
  assert.equal(sanitizeRpeInput("10.5", "10."), "10.");
  assert.equal(sanitizeRpeInput("11", "10"), "10");
  assert.equal(formatRpeValue("8.0"), "8");
  assert.equal(parseRpeValue("9.5"), 9.5);
  assert.equal(parseRpeValue(""), null);
  assert.equal(
    workoutUsesRpeTracking({
      fullWorkoutData: [{ sets: [{ completed: true, rpe: "8.5" }] }],
    }),
    true,
  );
  assert.equal(workoutUsesRpeTracking({ rpeTrackingEnabled: true }), true);
  assert.equal(workoutUsesRpeTracking({ fullWorkoutData: [] }), false);
  assert.deepEqual(
    chooseHeaviestRpeSet(
      { weight: 100, rpe: 9.5 },
      { weight: 110, rpe: 8 },
    ),
    { weight: 110, rpe: 8 },
  );
  assert.deepEqual(
    chooseHeaviestRpeSet(
      { weight: 110, rpe: 8 },
      { weight: 110, rpe: 9 },
    ),
    { weight: 110, rpe: 9 },
  );
});

test("RPE progress keeps exercise variants and attachments separate", () => {
  const {
    formatExercisePerformanceName,
    getExercisePerformanceKey,
  } = require(fromRoot("src/utils/performance.ts"));

  const normalBench = {
    name: "Barbell Bench Press",
    exerciseVariant: "Normal",
  };
  const pausedBench = {
    name: "Barbell Bench Press",
    exerciseVariant: "Paused",
  };
  const ropePushdown = {
    name: "Cable Pushdown",
    attachment: "Rope",
  };
  const straightBarPushdown = {
    name: "Cable Pushdown",
    attachment: "Straight Bar",
  };

  assert.notEqual(
    getExercisePerformanceKey(normalBench),
    getExercisePerformanceKey(pausedBench),
  );
  assert.notEqual(
    getExercisePerformanceKey(ropePushdown),
    getExercisePerformanceKey(straightBarPushdown),
  );
  assert.equal(
    formatExercisePerformanceName(pausedBench),
    "Barbell Bench Press · Paused",
  );
});

test("set hints use latest warmups and best working sets by position", () => {
  const {
    buildBestHistoricalSetPositionHints,
  } = require(fromRoot("src/utils/setHistoryHints.ts"));

  const target = {
    name: "Barbell Bench Press",
    equipment: "Barbell",
    exerciseVariant: "Normal",
    is_unilateral: false,
  };
  const history = [
    {
      id: 1000,
      gymId: "gym-a",
      isKg: true,
      fullWorkoutData: [
        {
          ...target,
          sets: [
            { completed: true, isWarmup: true, weight: "70", reps: "5" },
            { completed: true, isWarmup: true, weight: "80", reps: "3" },
            { completed: true, weight: "100", reps: "5" },
            { completed: true, weight: "90", reps: "8" },
          ],
        },
      ],
    },
    {
      id: 2000,
      gymId: "gym-a",
      isKg: true,
      fullWorkoutData: [
        {
          ...target,
          sets: [
            { completed: true, isWarmup: true, weight: "65", reps: "5" },
            { completed: true, isWarmup: true, weight: "80", reps: "5" },
            { completed: true, weight: "100", reps: "7" },
            { completed: true, weight: "95", reps: "6" },
          ],
        },
        {
          ...target,
          exerciseVariant: "Paused",
          sets: [{ completed: true, weight: "200", reps: "10" }],
        },
      ],
    },
  ];

  const hints = buildBestHistoricalSetPositionHints(
    target,
    history,
    true,
    "gym-a",
  );
  assert.deepEqual(hints.warmup, [
    { weight: "65", reps: "5", repsL: "0", repsR: "0" },
    { weight: "80", reps: "5", repsL: "0", repsR: "0" },
  ]);
  assert.deepEqual(hints.working, [
    { weight: "100", reps: "7", repsL: "0", repsR: "0" },
    { weight: "95", reps: "6", repsL: "0", repsR: "0" },
  ]);
});

test("set hints stay within the selected gym even when machine brands match", () => {
  const {
    buildBestHistoricalSetPositionHints,
  } = require(fromRoot("src/utils/setHistoryHints.ts"));

  const target = {
    name: "Leg Extension",
    equipment: "Machine",
    equipmentTag: "Life Fitness",
    sets: [{ id: "working-1", weight: "", reps: "" }],
  };
  const history = [
    {
      id: 1000,
      gymId: "gym-a",
      isKg: true,
      fullWorkoutData: [
        {
          ...target,
          sets: [{ completed: true, weight: "80", reps: "10" }],
        },
      ],
    },
    {
      id: 2000,
      gymId: "gym-b",
      isKg: true,
      fullWorkoutData: [
        {
          ...target,
          sets: [{ completed: true, weight: "55", reps: "12" }],
        },
      ],
    },
  ];

  const gymAHints = buildBestHistoricalSetPositionHints(
    target,
    history,
    true,
    "gym-a",
  );
  const gymBHints = buildBestHistoricalSetPositionHints(
    target,
    history,
    true,
    "gym-b",
  );

  assert.equal(gymAHints.working[0].weight, "80");
  assert.equal(gymBHints.working[0].weight, "55");
});

test("template slot ids do not hide heavier library exercise history", () => {
  const {
    buildBestHistoricalSetPositionHints,
  } = require(fromRoot("src/utils/setHistoryHints.ts"));

  const target = {
    name: "Adductor Machine",
    originalExerciseId: "ex-288",
    equipment: "Machine",
    equipmentTag: "Life Fitness",
  };
  const history = [
    {
      id: 1000,
      gymId: "gym-a",
      isKg: true,
      fullWorkoutData: [
        {
          ...target,
          sets: [{ completed: true, weight: "48.75", reps: "12" }],
        },
      ],
    },
    {
      id: 2000,
      gymId: "gym-a",
      isKg: true,
      fullWorkoutData: [
        {
          ...target,
          originalExerciseId: "ex-template-slot",
          sets: [
            { completed: true, isWarmup: true, weight: "41.25", reps: "5" },
            { completed: true, weight: "60", reps: "9" },
          ],
        },
      ],
    },
  ];

  const hints = buildBestHistoricalSetPositionHints(
    target,
    history,
    true,
    "gym-a",
  );

  assert.deepEqual(hints.working[0], {
    weight: "60",
    reps: "9",
    repsL: "0",
    repsR: "0",
  });
  assert.equal(hints.working[1], undefined);
});

test("set hints preserve positions, brands, and units", () => {
  const {
    buildBestHistoricalSetPositionHints,
  } = require(fromRoot("src/utils/setHistoryHints.ts"));

  const target = {
    name: "Leg Press",
    equipment: "Machine",
    equipmentTag: "Precor",
    is_unilateral: false,
  };
  const history = [
    {
      id: 1000,
      isKg: true,
      fullWorkoutData: [
        {
          ...target,
          sets: [
            { completed: false, weight: "200", reps: "1" },
            { completed: true, weight: "100", reps: "8" },
          ],
        },
        {
          ...target,
          equipmentTag: "Hammer Strength",
          sets: [{ completed: true, weight: "300", reps: "10" }],
        },
      ],
    },
  ];

  const hints = buildBestHistoricalSetPositionHints(target, history, false);
  assert.deepEqual(hints.working[1], {
    weight: "220.46",
    reps: "8",
    repsL: "0",
    repsR: "0",
  });
  assert.equal(hints.working[0], undefined);
});

test("historical weights become real values while reps stay empty", () => {
  const {
    buildBestHistoricalSetPositionHints,
    createHistoricalWeightPrefillState,
    reconcileHistoricalWeightPrefills,
  } = require(fromRoot("src/utils/setHistoryHints.ts"));

  const exercise = {
    name: "Barbell Back Squat",
    originalExerciseId: "squat",
    exerciseVariant: "Normal",
    sets: [
      { id: "warmup-1", isWarmup: true, weight: "", reps: "" },
      { id: "working-1", isWarmup: false, weight: "", reps: "" },
    ],
  };
  const history = [
    {
      id: 1000,
      isKg: true,
      fullWorkoutData: [
        {
          ...exercise,
          sets: [
            { completed: true, isWarmup: true, weight: "100", reps: "3" },
            { completed: true, isWarmup: false, weight: "150", reps: "2" },
          ],
        },
      ],
    },
  ];
  const hints = [
    buildBestHistoricalSetPositionHints(exercise, history, true),
  ];
  const result = reconcileHistoricalWeightPrefills(
    [exercise],
    hints,
    createHistoricalWeightPrefillState([exercise]),
  );

  assert.equal(result.exercises[0].sets[0].weight, "100");
  assert.equal(result.exercises[0].sets[0].reps, "");
  assert.equal(result.exercises[0].sets[1].weight, "150");
  assert.equal(result.exercises[0].sets[1].reps, "");
  assert.deepEqual(result.state["working-1"], {
    mode: "auto",
    value: "150",
  });
});

test("automatic weights refresh safely without replacing manual values", () => {
  const {
    createHistoricalWeightPrefillState,
    markHistoricalWeightPrefillManual,
    reconcileHistoricalWeightPrefills,
  } = require(fromRoot("src/utils/setHistoryHints.ts"));

  const exercise = {
    name: "Cable Pushdown",
    attachment: "Rope",
    sets: [
      { id: "set-1", weight: "", reps: "" },
      { id: "set-2", weight: "", reps: "" },
    ],
  };
  const firstHints = [
    {
      warmup: [],
      working: [
        { weight: "30", reps: "10", repsL: "0", repsR: "0" },
        { weight: "25", reps: "12", repsL: "0", repsR: "0" },
      ],
    },
  ];
  const initial = reconcileHistoricalWeightPrefills(
    [exercise],
    firstHints,
    createHistoricalWeightPrefillState([exercise]),
  );
  const manuallyCleared = [
    {
      ...initial.exercises[0],
      sets: [
        { ...initial.exercises[0].sets[0], weight: "" },
        initial.exercises[0].sets[1],
      ],
    },
  ];
  const stateAfterManualClear = markHistoricalWeightPrefillManual(
    initial.state,
    "set-1",
  );
  const changedHints = [
    {
      warmup: [],
      working: [
        { weight: "35", reps: "8", repsL: "0", repsR: "0" },
        { weight: "27.5", reps: "10", repsL: "0", repsR: "0" },
      ],
    },
  ];
  const refreshed = reconcileHistoricalWeightPrefills(
    manuallyCleared,
    changedHints,
    stateAfterManualClear,
  );

  assert.equal(refreshed.exercises[0].sets[0].weight, "");
  assert.equal(refreshed.state["set-1"].mode, "manual");
  assert.equal(refreshed.exercises[0].sets[1].weight, "27.5");
  assert.deepEqual(refreshed.state["set-2"], {
    mode: "auto",
    value: "27.5",
  });
});

test("position changes update only incomplete automatic weights", () => {
  const {
    createHistoricalWeightPrefillState,
    reconcileHistoricalWeightPrefills,
  } = require(fromRoot("src/utils/setHistoryHints.ts"));

  const exercise = {
    name: "Romanian Deadlift",
    sets: [
      { id: "set-1", weight: "", reps: "" },
      { id: "set-2", weight: "", reps: "" },
    ],
  };
  const hints = [
    {
      warmup: [],
      working: [
        { weight: "140", reps: "5", repsL: "0", repsR: "0" },
        { weight: "130", reps: "6", repsL: "0", repsR: "0" },
      ],
    },
  ];
  const initial = reconcileHistoricalWeightPrefills(
    [exercise],
    hints,
    createHistoricalWeightPrefillState([exercise]),
  );
  const afterRemoval = [
    {
      ...initial.exercises[0],
      sets: [initial.exercises[0].sets[1]],
    },
  ];
  const shifted = reconcileHistoricalWeightPrefills(
    afterRemoval,
    hints,
    initial.state,
  );
  assert.equal(shifted.exercises[0].sets[0].weight, "140");

  const completed = [
    {
      ...shifted.exercises[0],
      sets: [{ ...shifted.exercises[0].sets[0], completed: true }],
    },
  ];
  const completedResult = reconcileHistoricalWeightPrefills(
    completed,
    [
      {
        warmup: [],
        working: [
          { weight: "160", reps: "3", repsL: "0", repsR: "0" },
        ],
      },
    ],
    shifted.state,
  );
  assert.equal(completedResult.exercises[0].sets[0].weight, "140");
  assert.equal(completedResult.state["set-2"].mode, "manual");
});

test("resumed prefill metadata preserves positions and custom identities", () => {
  const {
    buildBestHistoricalSetPositionHints,
    reconcileHistoricalWeightPrefills,
    restoreHistoricalWeightPrefillState,
  } = require(fromRoot("src/utils/setHistoryHints.ts"));

  const exercise = {
    name: "Custom Press",
    originalExerciseId: "custom_a",
    is_custom: true,
    sets: [
      { id: "auto", weight: "100", reps: "" },
      { id: "legacy", weight: "", reps: "" },
    ],
  };
  const restored = restoreHistoricalWeightPrefillState(
    { auto: { mode: "auto", value: "100" } },
    [exercise],
  );
  assert.deepEqual(restored.auto, { mode: "auto", value: "100" });
  assert.equal(restored.legacy.mode, "manual");

  const history = [
    {
      id: 2000,
      isKg: true,
      fullWorkoutData: [
        {
          ...exercise,
          sets: [
            { completed: true, weight: "1600", reps: "1" },
            { completed: true, weight: "120", reps: "5" },
          ],
        },
        {
          ...exercise,
          originalExerciseId: "custom_b",
          sets: [{ completed: true, weight: "500", reps: "10" }],
        },
      ],
    },
  ];
  const hints = buildBestHistoricalSetPositionHints(exercise, history, true);
  assert.deepEqual(hints.working[1], {
    weight: "120",
    reps: "5",
    repsL: "0",
    repsR: "0",
  });
  assert.equal(hints.working[0], undefined);

  const result = reconcileHistoricalWeightPrefills(
    [exercise],
    [hints],
    restored,
  );
  assert.equal(result.exercises[0].sets[0].weight, "");
  assert.equal(result.exercises[0].sets[1].weight, "");
});

test("legal versions accept only the current terms and privacy versions", () => {
  const { CURRENT_LEGAL_ACCEPTANCE } = require(fromRoot("src/constants/legal.ts"));
  const {
    isCurrentLegalAcceptance,
    normalizeLegalAcceptance,
  } = require(fromRoot("src/utils/legalVersions.ts"));

  assert.equal(isCurrentLegalAcceptance(CURRENT_LEGAL_ACCEPTANCE), true);
  assert.equal(
    isCurrentLegalAcceptance({
      termsVersion: "terms-old",
      privacyVersion: CURRENT_LEGAL_ACCEPTANCE.privacyVersion,
    }),
    false,
  );
  assert.deepEqual(
    normalizeLegalAcceptance({
      terms: CURRENT_LEGAL_ACCEPTANCE.termsVersion,
      privacy: CURRENT_LEGAL_ACCEPTANCE.privacyVersion,
      legalAcceptedAt: 123,
    }),
    {
      termsVersion: CURRENT_LEGAL_ACCEPTANCE.termsVersion,
      privacyVersion: CURRENT_LEGAL_ACCEPTANCE.privacyVersion,
      acceptedAt: 123,
    },
  );
});

test("firestore normalization strips unsupported undefined values", () => {
  const { __firebaseSyncTestables } = require(fromRoot("src/utils/firebaseSync.ts"));
  const normalized = __firebaseSyncTestables.normalizeForFirestore({
    keep: 1,
    drop: undefined,
    list: [undefined, 2, { nestedDrop: undefined, nestedKeep: "yes" }],
    object: { blank: undefined, nil: null },
  });

  assert.deepEqual(normalized, {
    keep: 1,
    list: [2, { nestedKeep: "yes" }],
    object: { nil: null },
  });
});

test("arm and shoulder cable exercises can explicitly select no attachment", () => {
  const {
    getExerciseAttachmentSelectionOptions,
  } = require(fromRoot("src/utils/customAttachments.ts"));
  const {
    NO_ATTACHMENT_OPTION_LABEL,
    getExerciseAttachmentForSave,
  } = require(fromRoot("src/utils/helpers.ts"));

  assert.equal(
    getExerciseAttachmentSelectionOptions({
      name: "Cable Pushdown",
      equipment: "Cable",
    })[0],
    NO_ATTACHMENT_OPTION_LABEL,
  );
  assert.equal(
    getExerciseAttachmentSelectionOptions({
      name: "Single Arm Cable Lateral Raise",
      equipment: "Cable",
    })[0],
    NO_ATTACHMENT_OPTION_LABEL,
  );
  assert.equal(
    getExerciseAttachmentForSave({
      name: "Cable Pushdown",
      equipment: "Cable",
      attachment: "",
    }),
    "",
  );
  assert.notEqual(
    getExerciseAttachmentSelectionOptions({
      name: "Lat Pulldown",
      equipment: "Cable",
    })[0],
    NO_ATTACHMENT_OPTION_LABEL,
  );
});

test("back cable attachment options stay specific to back movements", () => {
  const {
    formatExerciseDisplayName,
    getExerciseAttachmentForSave,
    getExerciseAttachmentOptions,
  } = require(fromRoot("src/utils/helpers.ts"));

  const latPulldownOptions = getExerciseAttachmentOptions({
    name: "Lat Pulldown",
    muscle: "Back",
    equipment: "Cable",
    attachmentOptions: [
      "Straight Bar",
      "V-Bar",
      "Rope",
      "EZ Bar",
      "D-Handle",
      "D-Handles",
      "Lat Pulldown Bar",
      "Ankle Strap",
      "Cuff",
    ],
  });

  assert.deepEqual(latPulldownOptions, [
    "Straight Bar",
    "V-Bar",
    "EZ Bar",
    "D-Handles",
    "MAG Grip",
    "Wide Grip Bar",
    "Neutral Grip Bar",
  ]);
  assert.equal(
    formatExerciseDisplayName({
      name: "Lat Pulldown",
      muscle: "Back",
      equipment: "Cable",
      attachment: "Lat Pulldown Bar",
    }),
    "Lat Pulldown",
  );
  assert.equal(
    getExerciseAttachmentForSave({
      name: "Lat Pulldown",
      muscle: "Back",
      equipment: "Cable",
    }),
    undefined,
  );

  const cableRowOptions = getExerciseAttachmentOptions({
    name: "Cable Row",
    muscle: "Back",
    equipment: "Cable",
  });
  assert.equal(cableRowOptions.includes("Ankle Strap"), false);
  assert.equal(cableRowOptions.includes("Cuff"), false);
  assert.equal(cableRowOptions.includes("D-Handle"), false);
  assert.equal(cableRowOptions.includes("Rope"), false);
  assert.equal(cableRowOptions.includes("D-Handles"), true);
});

test("vetted cable attachment defaults stay clean", () => {
  const {
    formatExerciseDisplayName,
    getExerciseAttachmentOptions,
  } = require(fromRoot("src/utils/helpers.ts"));

  assert.deepEqual(
    getExerciseAttachmentOptions({
      name: "Cable Chest Fly",
      muscle: "Chest",
      equipment: "Cable",
      attachmentOptions: ["D-Handles", "D-Handle", "Cuff"],
    }),
    ["D-Handles"],
  );
  assert.deepEqual(
    getExerciseAttachmentOptions({
      name: "Cable Front Raise",
      muscle: "Shoulders",
      equipment: "Cable",
    }),
    ["Straight Bar", "Rope", "D-Handles"],
  );
  assert.deepEqual(
    getExerciseAttachmentOptions({
      name: "Cable Pushdown (V-Bar)",
      muscle: "Arms",
      equipment: "Cable",
      attachmentOptions: [
        "Straight Bar",
        "EZ Bar",
        "V-Bar",
        "Rope",
        "D-Handle",
        "Cuff",
      ],
    }),
    ["Straight Bar", "EZ Bar", "Rope"],
  );
  assert.deepEqual(
    getExerciseAttachmentOptions({
      name: "Single Arm Pushdown",
      muscle: "Arms",
      equipment: "Cable",
    }),
    ["D-Handle", "Cuff", "Rope"],
  );
  assert.deepEqual(
    getExerciseAttachmentOptions({
      name: "Single Arm Overhead Cable Extension",
      muscle: "Arms",
      equipment: "Cable",
    }),
    ["D-Handle", "Cuff", "Rope"],
  );
  assert.deepEqual(
    getExerciseAttachmentOptions({
      name: "Crossbody Cable Tricep Extension",
      muscle: "Arms",
      equipment: "Cable",
    }),
    ["D-Handle", "Cuff", "Rope"],
  );
  assert.deepEqual(
    getExerciseAttachmentOptions({
      name: "Cable Kickback",
      muscle: "Arms",
      equipment: "Cable",
    }),
    ["D-Handle", "Ankle Strap", "Cuff", "Rope"],
  );
  assert.deepEqual(
    getExerciseAttachmentOptions({
      name: "Reverse Cable Curl",
      muscle: "Arms",
      equipment: "Cable",
    }),
    ["Straight Bar", "EZ Bar", "D-Handles"],
  );
  assert.deepEqual(
    getExerciseAttachmentOptions({
      name: "Cable Hammer Curl",
      muscle: "Arms",
      equipment: "Cable",
    }),
    ["Rope", "Cuff"],
  );
  assert.deepEqual(
    getExerciseAttachmentOptions({
      name: "Single Arm Cable Hammer Curl",
      muscle: "Arms",
      equipment: "Cable",
      attachmentOptions: ["Cuff", "Rope", "D-Handle"],
    }),
    ["Rope", "Cuff"],
  );
  assert.equal(
    formatExerciseDisplayName({
      name: "Rope Hammer Curl",
      muscle: "Arms",
      equipment: "Cable",
      attachment: "Rope",
    }),
    "Cable Hammer Curl · Rope",
  );
});

test("history exercise migration preserves factual old attachments", () => {
  const { __firebaseSyncTestables } = require(fromRoot("src/utils/firebaseSync.ts"));

  const workout = {
    id: "history-attachment-test",
    date: "2026-07-25",
    workoutName: "Arms",
    volume: 1000,
    fullWorkoutData: [
      { name: "Cable Pushdown (V-Bar)", muscle: "Arms", equipment: "Cable" },
      { name: "Rope Hammer Curl", muscle: "Arms", equipment: "Cable" },
      {
        name: "Single Arm Rope Hammer Curl",
        muscle: "Arms",
        equipment: "Cable",
      },
      {
        name: "Cable Chest Fly (Single Handles)",
        muscle: "Chest",
        equipment: "Cable",
      },
      { name: "Cable Pushdown", muscle: "Arms", equipment: "Cable" },
    ],
    prs: [
      {
        id: "pr-1",
        exerciseName: "Rope Hammer Curl",
        displayName: "Rope Hammer Curl",
        variant: "Normal",
        attachment: null,
      },
    ],
  };

  const [migrated] =
    __firebaseSyncTestables.normalizeWorkoutHistoryExerciseRecords([workout]);

  assert.deepEqual(
    migrated.fullWorkoutData.map((exercise) => ({
      name: exercise.name,
      attachment: exercise.attachment,
    })),
    [
      { name: "Cable Pushdown", attachment: "V-Bar" },
      { name: "Cable Hammer Curl", attachment: "Rope" },
      { name: "Single Arm Cable Hammer Curl", attachment: "Rope" },
      { name: "Cable Chest Fly", attachment: "D-Handles" },
      { name: "Cable Pushdown", attachment: undefined },
    ],
  );
  assert.equal(migrated.prs[0].exerciseName, "Cable Hammer Curl");
  assert.equal(migrated.prs[0].displayName, "Cable Hammer Curl · Rope");
  assert.equal(migrated.prs[0].attachment, "Rope");

  const sanitized =
    __firebaseSyncTestables.sanitizeWorkoutForStorage(workout);
  assert.equal(sanitized.fullWorkoutData[0].attachment, "V-Bar");
  assert.equal(sanitized.fullWorkoutData[4].attachment, undefined);
});

test("backup validation and merge helpers reject unsafe shapes and skip duplicates", () => {
  const { __firebaseSyncTestables } = require(fromRoot("src/utils/firebaseSync.ts"));
  const validData = { workouts: [], templates: [] };

  assert.equal(
    __firebaseSyncTestables.validateIronVaultBackupShape({
      app: "IronVault",
      type: "ironvault-backup",
      version: 1,
      data: validData,
    }),
    validData,
  );
  assert.throws(
    () =>
      __firebaseSyncTestables.validateIronVaultBackupShape({
        app: "Other",
        type: "ironvault-backup",
        data: {},
      }),
    /valid IronVault backup/,
  );
  assert.throws(
    () =>
      __firebaseSyncTestables.validateIronVaultBackupShape({
        app: "IronVault",
        type: "ironvault-backup",
        version: 2,
        data: {},
      }),
    /newer IronVault version/,
  );

  assert.deepEqual(
    __firebaseSyncTestables.mergeMissingWorkoutsOnly(
      [{ id: "w1" }],
      [{ id: "w1" }, { id: "w2" }, { noId: true }],
    ),
    { merged: [{ id: "w1" }, { id: "w2" }], added: 1 },
  );
  assert.deepEqual(
    __firebaseSyncTestables.mergeMissingObjectsOnly(
      [{ name: "Bench Press" }],
      [{ name: "bench press" }, { id: "custom_1", name: "Incline Press" }],
    ),
    {
      merged: [
        { name: "Bench Press" },
        { id: "custom_1", name: "Incline Press" },
      ],
      added: 1,
    },
  );
  assert.deepEqual(
    __firebaseSyncTestables.mergeMissingObjectsOnly(
      [{ id: "gym-a", name: "Anytime Fitness" }],
      [
        { id: "gym-b", name: "anytime   fitness" },
        { id: "gym-c", name: "Home Gym" },
      ],
    ),
    {
      merged: [
        { id: "gym-a", name: "Anytime Fitness" },
        { id: "gym-c", name: "Home Gym" },
      ],
      added: 1,
    },
  );
  assert.deepEqual(
    __firebaseSyncTestables.mergeMissingStringsOnly(["Squat"], ["Squat", "Deadlift"]),
    { merged: ["Squat", "Deadlift"], added: 1 },
  );
});

test("config sanitizers collapse duplicate gyms/templates from delayed sync", () => {
  const { __firebaseSyncTestables } = require(fromRoot("src/utils/firebaseSync.ts"));

  assert.deepEqual(
    __firebaseSyncTestables.sanitizeGymsForStorage([
      { id: "gym-local", name: "Anytime Fitness", variants: ["Prime"] },
      {
        id: "gym-cloud",
        name: "anytime   fitness",
        variants: ["Prime", "Rogue"],
      },
    ]),
    [
      {
        id: "gym-local",
        name: "Anytime Fitness",
        defaultMachineBrand: null,
        variants: ["Prime", "Rogue"],
      },
    ],
  );

  const reconciled =
    __firebaseSyncTestables.reconcileTemplatesAndFoldersForStorage(
      [
        {
          id: "tpl-old",
          name: "Upper A",
          exercises: [{ name: "Bench", sets: [{ isWarmup: false }] }],
          updatedAt: 1,
        },
        {
          id: "tpl-new",
          name: "upper   a",
          exercises: [
            { name: "Bench", sets: [{ isWarmup: false }] },
            { name: "Row", sets: [{ isWarmup: false }] },
          ],
          updatedAt: 2,
        },
      ],
      [
        {
          id: "folder-1",
          name: "Split",
          templateIds: ["tpl-old"],
          days: [{ dayNumber: 1, type: "template", templateId: "tpl-old" }],
        },
      ],
    );

  assert.equal(reconciled.templates.length, 1);
  assert.equal(reconciled.templates[0].id, "tpl-new");
  assert.deepEqual(reconciled.folders[0].templateIds, ["tpl-new"]);
  assert.equal(reconciled.folders[0].days[0].templateId, "tpl-new");
});

test("backup settings sanitizer keeps only safe supported settings", () => {
  const { __firebaseSyncTestables } = require(fromRoot("src/utils/firebaseSync.ts"));
  const sanitized = __firebaseSyncTestables.sanitizeBackupSettings({
    user_metric: "KILOGRAMS".repeat(40),
    rest_time: 90,
    rest_timer_enabled: true,
    advanced_features_enabled: "true",
    rpe_tracking_enabled: "false",
    plates_kg: [20, 10, 5],
    unknown_key: "remove me",
    plates_lbs: Array.from({ length: 101 }, (_, index) => index),
  });

  assert.equal(sanitized.user_metric.length, 200);
  assert.equal(sanitized.rest_time, 90);
  assert.equal(sanitized.rest_timer_enabled, true);
  assert.equal(sanitized.rpe_tracking_enabled, false);
  assert.equal(sanitized.advanced_features_enabled, true);
  assert.deepEqual(sanitized.plates_kg, [20, 10, 5]);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitized, "unknown_key"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitized, "plates_lbs"), false);
});

test("deleted config markers dedupe ids and drop stale records", () => {
  const { __firebaseSyncTestables } = require(fromRoot("src/utils/firebaseSync.ts"));
  const now = Date.now();
  const old = now - 181 * 24 * 60 * 60 * 1000;

  assert.deepEqual(
    __firebaseSyncTestables.normalizeDeletedConfigRecords([
      { id: "folder-1", deletedAt: now - 2000 },
      { id: "folder-1", deletedAt: now - 1000 },
      { id: "folder-2", deletedAt: now },
      { id: "folder-old", deletedAt: old },
      { id: "", deletedAt: now },
      null,
    ]),
    [
      { id: "folder-2", deletedAt: now },
      { id: "folder-1", deletedAt: now - 1000 },
    ],
  );

  assert.deepEqual(
    __firebaseSyncTestables.normalizeDeletedConfigValueRecords([
      { value: "Prime", deletedAt: now - 2000 },
      { value: " prime ", deletedAt: now - 1000 },
      { value: "Hammer   Strength", deletedAt: now },
      { value: "old", deletedAt: old },
      { value: "", deletedAt: now },
      null,
    ]),
    [
      { value: "hammer strength", deletedAt: now },
      { value: "prime", deletedAt: now - 1000 },
    ],
  );

  assert.deepEqual(
    __firebaseSyncTestables.normalizeDeletedConfigNestedValueRecords([
      { parentId: "gym-1", value: "Prime", deletedAt: now - 2000 },
      { gymId: "gym-1", value: " prime ", deletedAt: now - 1000 },
      { parentId: "gym-2", name: "Hammer   Strength", deletedAt: now },
      { parentId: "gym-3", value: "old", deletedAt: old },
      { parentId: "", value: "Prime", deletedAt: now },
      null,
    ]),
    [
      { parentId: "gym-2", value: "hammer strength", deletedAt: now },
      { parentId: "gym-1", value: "prime", deletedAt: now - 1000 },
    ],
  );
});

test("template sharing creates local validated files and rejects tampering", async () => {
  const {
    buildTemplateImportPreview,
    createTemplateShareEnvelope,
    parseTemplateShareFile,
    serializeTemplateShareEnvelope,
  } = require(fromRoot("src/utils/templateSharing.ts"));

  const envelope = await createTemplateShareEnvelope(
    {
      name: "Upper A",
      exercises: [
        {
          name: "Barbell Bench Press",
          exerciseVariant: "Paused",
          muscle: "Chest",
          sets: [{ isWarmup: true }, { isWarmup: false }],
        },
        {
          name: "Custom Press",
          muscle: "Chest",
          sets: [{ isWarmup: false }],
        },
      ],
    },
    [
      {
        name: "Custom Press",
        muscle: "Chest",
        is_custom: true,
        reminder: "Keep elbows tucked",
      },
    ],
  );

  const payload = await parseTemplateShareFile(
    serializeTemplateShareEnvelope(envelope),
  );
  const preview = buildTemplateImportPreview(payload, []);

  assert.equal(payload.template.name, "Upper A");
  assert.deepEqual(payload.template.exercises[0].variationOptions, [
    "Normal",
    "Paused",
    "Tempo",
  ]);
  assert.equal(preview.exerciseCount, 2);
  assert.equal(preview.setCount, 3);
  assert.equal(preview.customExercisesToAdd.length, 1);
  assert.equal(preview.customExercisesToAdd[0].name, "Custom Press");

  const tampered = JSON.parse(serializeTemplateShareEnvelope(envelope));
  tampered.payload.template.name = "Edited Name";
  await assert.rejects(
    () => parseTemplateShareFile(JSON.stringify(tampered)),
    /changed|corrupted/,
  );
});

test("advanced features default off, preserve legacy opt-ins, and override child settings", async () => {
  const { readAdvancedFeaturesEnabled } = require(fromRoot("src/utils/advancedFeatures.ts"));
  const { readNextSessionNotesEnabled } = require(fromRoot("src/utils/nextSessionNotes.ts"));
  const uid = "advanced-test";
  assert.equal(await readAdvancedFeaturesEnabled(null), false);
  assert.equal(await readAdvancedFeaturesEnabled(uid), false);
  await asyncStorageMock.setItem(`@rpe_tracking_enabled_${uid}`, "true");
  assert.equal(await readAdvancedFeaturesEnabled(uid), true);
  await asyncStorageMock.setItem(`@next_session_notes_enabled_${uid}`, "true");
  assert.equal(await readNextSessionNotesEnabled(uid), true);
  await asyncStorageMock.setItem(`@advanced_features_enabled_${uid}`, "false");
  assert.equal(await readAdvancedFeaturesEnabled(uid), false);
  assert.equal(await readNextSessionNotesEnabled(uid), false);
  await asyncStorageMock.setItem(`@advanced_features_enabled_${uid}`, "true");
  assert.equal(await readNextSessionNotesEnabled(uid), true);
});

test("normal split plans apply once and stale sessions cannot consume newer plans", async () => {
  const {
    consumeNextSplitSessionPlan,
    prepareTemplateWithNextSplitSessionPlan,
    readNextSplitSessionPlan,
    saveNextSplitSessionPlan,
  } = require(fromRoot("src/utils/nextSplitSessionPlans.ts"));

  const uid = "split-plan-user";
  const slot = {
    folderId: "upper-lower",
    dayNumber: 1,
    templateId: "upper-a",
  };
  const template = {
    id: "upper-a",
    name: "Upper A",
    exercises: [
      {
        id: "bench",
        name: "Barbell Bench Press",
        sets: [
          { isWarmup: true },
          { isWarmup: false },
          { isWarmup: false },
        ],
      },
    ],
  };

  const firstDraft = JSON.parse(JSON.stringify(template));
  firstDraft.exercises[0].sets[1].plannedWeight = "120";
  firstDraft.exercises[0].sets[2].plannedReps = "5";
  firstDraft.exercises[0].sets[2].targetRpe = "8";
  const firstPlan = await saveNextSplitSessionPlan(uid, slot, firstDraft);
  assert.ok(firstPlan?.id);
  const disabled = await prepareTemplateWithNextSplitSessionPlan(uid, slot, template);
  assert.equal(disabled.context, null);
  assert.equal(disabled.template.exercises[0].sets[1].plannedWeight, undefined);
  assert.equal((await readNextSplitSessionPlan(uid, slot))?.id, firstPlan.id);
  await asyncStorageMock.setItem(`@advanced_features_enabled_${uid}`, "true");
  const prepared = await prepareTemplateWithNextSplitSessionPlan(
    uid,
    slot,
    template,
  );
  assert.equal(prepared.template.exercises[0].sets[0].plannedWeight, undefined);
  assert.equal(prepared.template.exercises[0].sets[1].plannedWeight, "120");
  assert.equal(prepared.template.exercises[0].sets[1].plannedReps, undefined);
  assert.equal(prepared.template.exercises[0].sets[2].plannedReps, "5");
  assert.equal(prepared.template.exercises[0].sets[2].targetRpe, "8");
  assert.equal(template.exercises[0].sets[1].plannedWeight, undefined);

  const revisedTemplate = JSON.parse(JSON.stringify(firstDraft));
  revisedTemplate.exercises[0].sets[1].plannedWeight = "125";
  const revisedPlan = await saveNextSplitSessionPlan(uid, slot, revisedTemplate);
  assert.notEqual(revisedPlan?.id, prepared.context?.planId);
  assert.equal(
    await consumeNextSplitSessionPlan(uid, prepared.context),
    false,
  );
  assert.equal((await readNextSplitSessionPlan(uid, slot))?.id, revisedPlan?.id);

  const revisedPrepared = await prepareTemplateWithNextSplitSessionPlan(
    uid,
    slot,
    template,
  );
  assert.equal(revisedPrepared.template.exercises[0].sets[1].plannedWeight, "125");
  assert.equal(
    await consumeNextSplitSessionPlan(uid, revisedPrepared.context),
    true,
  );
  assert.equal(await readNextSplitSessionPlan(uid, slot), null);
});

test("training blocks generate isolated weeks, deload safely, and resolve calendar days", () => {
  const {
    addLocalDays,
    clearTrainingBlockPlannedValues,
    createTrainingBlock,
    findFutureRestDatesInWeek,
    getTrainingBlockOccurrence,
    regenerateTrainingBlockWeek,
    resumeTrainingBlock,
    rescheduleOccurrenceToRestDay,
    skipTrainingBlockOccurrence,
    startOfLocalDay,
    updateTrainingBlockDay,
  } = require(fromRoot("src/utils/trainingBlocks.ts"));

  const startDate = startOfLocalDay(new Date(2026, 8, 28));
  const template = {
    id: "upper",
    name: "Upper",
    exercises: [
      {
        id: "bench",
        name: "Barbell Bench Press",
        sets: [
          { isWarmup: true },
          { isWarmup: false },
          { isWarmup: false },
          { isWarmup: false },
        ],
      },
      {
        id: "row",
        name: "Cable Row",
        sets: [{ isWarmup: false }],
      },
    ],
  };
  const block = createTrainingBlock({
    name: "Strength Block",
    startDate,
    weekCount: 4,
    deloadWeeks: [4],
    unit: "KG",
    sourceDays: [
      { dayNumber: 1, type: "template", templateId: "upper" },
      { dayNumber: 2, type: "rest", templateId: null },
      { dayNumber: 3, type: "rest", templateId: null },
    ],
    templates: [template],
  });

  const normalBenchSets = block.weeks[0].days[0].template.exercises[0].sets;
  const deloadBenchSets = block.weeks[3].days[0].template.exercises[0].sets;
  const deloadRowSets = block.weeks[3].days[0].template.exercises[1].sets;
  assert.equal(normalBenchSets.filter((set) => !set.isWarmup).length, 3);
  assert.equal(deloadBenchSets.filter((set) => !set.isWarmup).length, 2);
  assert.equal(deloadRowSets.filter((set) => !set.isWarmup).length, 1);
  assert.equal(block.weeks[0].deloadMode, null);
  assert.equal(block.weeks[3].deloadMode, "reduceSets");

  const sameSetsDeload = regenerateTrainingBlockWeek(block, 4, "keepSets");
  assert.equal(sameSetsDeload.weeks[3].isDeload, true);
  assert.equal(sameSetsDeload.weeks[3].deloadMode, "keepSets");
  assert.equal(
    sameSetsDeload.weeks[3].days[0].template.exercises[0].sets.filter(
      (set) => !set.isWarmup,
    ).length,
    3,
  );

  const standardWeek = regenerateTrainingBlockWeek(sameSetsDeload, 4, null);
  assert.equal(standardWeek.weeks[3].isDeload, false);
  assert.equal(standardWeek.weeks[3].deloadMode, null);
  assert.equal(standardWeek.deloadWeeks.includes(4), false);

  const keepSetsBlock = createTrainingBlock({
    name: "Technique Block",
    startDate,
    weekCount: 4,
    deloadWeeks: [4],
    deloadMode: "keepSets",
    unit: "KG",
    sourceDays: [
      { dayNumber: 1, type: "template", templateId: "upper" },
    ],
    templates: [template],
  });
  assert.equal(keepSetsBlock.weeks[3].deloadMode, "keepSets");
  assert.equal(
    keepSetsBlock.weeks[3].days[0].template.exercises[0].sets.filter(
      (set) => !set.isWarmup,
    ).length,
    3,
  );

  const first = getTrainingBlockOccurrence(block, startDate);
  const looped = getTrainingBlockOccurrence(block, addLocalDays(startDate, 28));
  assert.equal(first.displayName, "W1D1 · Upper");
  assert.equal(looped.weekNumber, 1);
  assert.equal(looped.dayNumber, 1);
  assert.equal(looped.cycleNumber, 1);

  const plannedDay = JSON.parse(JSON.stringify(block.weeks[0].days[0]));
  plannedDay.template.exercises[0].sets[1].plannedWeight = "150";
  plannedDay.template.exercises[0].sets[1].plannedReps = "2";
  plannedDay.template.exercises[0].sets[1].targetRpe = "8";
  const planned = updateTrainingBlockDay(block, 1, 1, plannedDay);
  assert.equal(
    planned.weeks[0].days[0].template.exercises[0].sets[1].plannedWeight,
    "150",
  );
  const cleared = clearTrainingBlockPlannedValues(planned);
  assert.equal(
    cleared.weeks[0].days[0].template.exercises[0].sets[1].plannedWeight,
    undefined,
  );

  const moved = rescheduleOccurrenceToRestDay(
    block,
    startDate,
    addLocalDays(startDate, 2),
  );
  assert.equal(getTrainingBlockOccurrence(moved, startDate).day.type, "rest");
  assert.equal(
    getTrainingBlockOccurrence(moved, addLocalDays(startDate, 2)).day.type,
    "template",
  );
  const futureRestDates = findFutureRestDatesInWeek(
    block,
    startDate,
    addLocalDays(startDate, 2),
  );
  assert.equal(futureRestDates[0], addLocalDays(startDate, 2));
  assert.equal(futureRestDates.includes(addLocalDays(startDate, 1)), false);

  const skipped = skipTrainingBlockOccurrence(block, startDate);
  assert.equal(getTrainingBlockOccurrence(skipped, startDate).day.type, "rest");
  assert.equal(getTrainingBlockOccurrence(skipped, startDate).day.label, "Skipped");

  const futureResumeDate = addLocalDays(Date.now(), 5);
  const waitingToResume = resumeTrainingBlock(block, 2, 3, futureResumeDate);
  assert.equal(waitingToResume.status, "paused");
  assert.equal(waitingToResume.pauseState.weekNumber, 2);
  assert.equal(waitingToResume.pauseState.dayNumber, 3);
  assert.equal(waitingToResume.pauseState.resumeDate, futureResumeDate);
  assert.equal(getTrainingBlockOccurrence(waitingToResume, Date.now()), null);
});

(async () => {
  let failures = 0;
  for (const { name, fn } of tests) {
    try {
      await fn();
      console.log(`PASS ${name}`);
    } catch (error) {
      failures += 1;
      console.error(`FAIL ${name}`);
      console.error(error);
    }
  }

  if (failures > 0) {
    console.error(`\n${failures} smoke test${failures === 1 ? "" : "s"} failed.`);
    process.exit(1);
  }

  console.log(`\n${tests.length} smoke tests passed.`);
})();

#!/usr/bin/env node
// Event/state tests without mounting native views. Device layout needs separate QA.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
let current;
const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter(child => child !== false && child != null) }),
  Fragment: "Fragment",
  useState(initial) {
    const state = current;
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = typeof initial === "function" ? initial() : initial;
    return [state.values[index], value => { state.values[index] = typeof value === "function" ? value(state.values[index]) : value; }];
  },
  useRef(initial) { return React.useState({ current: initial })[0]; },
  useMemo: fn => fn(),
  useCallback: fn => fn,
  useEffect: () => {},
};
const native = Object.fromEntries(["View", "Text", "TextInput", "TouchableOpacity", "ScrollView", "KeyboardAvoidingView"].map(name => [name, name]));
Object.assign(native, { StyleSheet: { create: value => value }, Alert: { alert() {} }, Keyboard: { dismiss() {} }, Platform: { OS: "ios" }, BackHandler: { addEventListener: () => ({ remove() {} }) } });
const pickerDialogs = [];
native.Platform.select = options => options[native.Platform.OS] ?? options.default;
const nativePicker = { __esModule: true, default: "NativePicker", DateTimePickerAndroid: { open: options => pickerDialogs.push(options), dismiss: async () => {} } };
const cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file);
  const exports = {};
  cache.set(file, exports);
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2020 },
    fileName: file,
  }).outputText;
  vm.runInNewContext(code, {
    exports,
    setTimeout,
    clearTimeout,
    require(name) {
      if (name === "react") return React;
      if (name === "react-native") return native;
      if (name === "@react-navigation/native") return { useIsFocused: () => true };
      if (name === "@react-native-community/datetimepicker") return nativePicker;
      if (name === "@expo/vector-icons") return { Ionicons: "Ionicons" };
      if (name === "react-native-safe-area-context") return { SafeAreaView: "SafeAreaView" };
      if (name.startsWith(".")) {
        const base = path.resolve(path.dirname(file), name);
        const target = [base + ".ts", base + ".tsx", path.join(base, "index.ts")].find(candidate => fs.existsSync(candidate));
        if (target) return load(target);
      }
      throw new Error(`Unexpected practice dependency: ${name}`);
    },
  }, { filename: file });
  return exports;
}
function mount(Component, props = {}) {
  const state = { values: [], cursor: 0 };
  const app = { tree: null, render() { current = state; state.cursor = 0; app.tree = Component(props); return app; } };
  return app.render();
}
function nodes(node) { return !node || typeof node !== "object" ? [] : [node, ...node.children.flatMap(nodes)]; }
function text(node) { return typeof node === "string" || typeof node === "number" ? String(node) : node?.children?.map(text).join(" ") || ""; }
function control(app, label) {
  const found = nodes(app.tree).find(node => node.props.accessibilityLabel === label);
  assert.ok(found, `Missing control: ${label}`); return found;
}
function pressText(app, label) {
  const found = nodes(app.tree).find(node => node.type === "TouchableOpacity" && text(node).includes(label));
  assert.ok(found, `Missing button: ${label}`); found.props.onPress(); app.render();
}
function input(app, label, value) { control(app, label).props.onChangeText(value); app.render(); }
function press(app, label) { control(app, label).props.onPress(); app.render(); }

const { PlanPractice, SplitPractice } = load(path.join(root, "src/components/GuidePlanningDemos.tsx"));
const WorkoutPractice = load(path.join(root, "src/components/GuidePlayground.tsx")).default;
const Guide = load(path.join(root, "src/components/OnboardingGuide.tsx")).default;

const workout = mount(WorkoutPractice);
press(workout, "Complete practice set");
assert.equal(control(workout, "Complete practice set").props.accessibilityState.checked, false);
input(workout, "Practice reps", "8");
press(workout, "Complete practice set");
assert.equal(control(workout, "Complete practice set").props.accessibilityState.checked, true);
pressText(workout, "Finish practice workout");
assert.ok(text(workout.tree).includes("Practice complete"));
press(workout, "Reset practice workout");
assert.equal(control(workout, "Practice reps").props.value, "");
assert.equal(control(workout, "Practice weight in kilograms").props.value, "60");
console.log("PASS practice set validates, finishes without RPE, and resets");

press(workout, "Auto Check Sets");
press(workout, "Show optional RPE in this demo");
input(workout, "Practice reps", "8");
assert.equal(control(workout, "Complete practice set").props.accessibilityState.checked, false);
control(workout, "Practice reps").props.onBlur(); workout.render();
assert.equal(control(workout, "Complete practice set").props.accessibilityState.checked, true);
assert.equal(control(workout, "Practice RPE, optional").props.value, "");
input(workout, "Practice weight in kilograms", "0");
control(workout, "Practice weight in kilograms").props.onBlur(); workout.render();
assert.equal(control(workout, "Complete practice set").props.accessibilityState.checked, false);
press(workout, "Add practice set");
input(workout, "Practice weight in kilograms 2", "40");
input(workout, "Practice reps 2", "5");
press(workout, "Practice set 2 type: working");
control(workout, "Practice reps 2").props.onBlur(); workout.render();
assert.equal(control(workout, "Complete practice set 2").props.accessibilityState.checked, true);
assert.equal(control(workout, "Practice weight in kilograms 2").props.value, "40");
control(workout, "Practice set 2 type: warm-up").props.onLongPress(); workout.render();
press(workout, "Cancel practice set deletion");
assert.ok(control(workout, "Practice reps 2"));
control(workout, "Practice set 2 type: warm-up").props.onLongPress(); workout.render();
press(workout, "Delete practice set");
assert.ok(!nodes(workout.tree).some(node => node.props.accessibilityLabel === "Practice reps 2"));
assert.equal(control(workout, "Practice weight in kilograms").props.value, "0");
press(workout, "Reset practice workout");
for (let i = 0; i < 12; i++) press(workout, "Add practice set");
assert.equal(nodes(workout.tree).filter(node => node.props.accessibilityRole === "checkbox").length, 3);
press(workout, "Practice set 2 type: working");
press(workout, "Add practice set");
assert.equal(nodes(workout.tree).filter(node => node.props.accessibilityRole === "checkbox").length, 3);
press(workout, "Reset practice workout");
control(workout, "Practice set 1 type: working").props.onLongPress(); workout.render();
assert.ok(!nodes(workout.tree).some(node => node.props.accessibilityLabel === "Delete practice set"));
assert.equal(nodes(workout.tree).filter(node => node.props.accessibilityRole === "checkbox").length, 1);
input(workout, "Practice weight in kilograms", "1500");
input(workout, "Practice weight in kilograms", "15001");
assert.equal(control(workout, "Practice weight in kilograms").props.value, "1500");
input(workout, "Practice reps", "100");
assert.equal(control(workout, "Practice reps").props.value, "99");
console.log("PASS practice add/delete/type changes, set limits and blur auto-check without RPE");

const split = mount(SplitPractice);
input(split, "Practice folder name", "a".repeat(70));
assert.equal(control(split, "Practice folder name").props.value.length, 50);
pressText(split, "Add sample Upper");
press(split, "Day 1: Upper");
press(split, "Activate sample split");
assert.ok(text(split.tree).includes("HOME PREVIEW Upper"));
press(split, "Preview day 2");
assert.ok(text(split.tree).includes("HOME PREVIEW Rest Day"));
press(split, "Activate sample split");
assert.ok(text(split.tree).includes("HOME PREVIEW Free Training"));
assert.ok(!text(mount(SplitPractice).tree).includes("HOME PREVIEW"));
console.log("PASS practice split assigns days and previews active/rest/disabled states");

const plan = mount(PlanPractice);
input(plan, "Practice planned weight", "1500");
input(plan, "Practice planned weight", "15001");
assert.equal(control(plan, "Practice planned weight").props.value, "1500");
input(plan, "Practice planned reps", "100");
assert.equal(control(plan, "Practice planned reps").props.value, "99");
input(plan, "Practice planned reps", "");
input(plan, "Practice planned weight", "75");
input(plan, "Practice target RPE", "8.5");
pressText(plan, "Preview workout");
assert.equal(control(plan, "Preview actual weight").props.value, "75");
assert.equal(control(plan, "Preview actual reps").props.value, "");
assert.equal(control(plan, "Preview actual RPE").props.value, "");
assert.equal(control(plan, "Preview actual RPE").props.placeholder, "8.5");
press(plan, "Complete preview set");
assert.equal(control(plan, "Complete preview set").props.accessibilityState.checked, false);
input(plan, "Preview actual reps", "5");
press(plan, "Complete preview set");
assert.equal(control(plan, "Complete preview set").props.accessibilityState.checked, true);
input(plan, "Preview actual weight", "");
assert.equal(control(plan, "Preview actual weight").props.value, "");
assert.equal(control(plan, "Preview actual weight").props.placeholder, "60");
const blankPlan = mount(PlanPractice);
pressText(blankPlan, "Preview workout");
assert.equal(control(blankPlan, "Preview actual weight").props.value, "60");
console.log("PASS planned values stay separate from hints and optional actual RPE");

let exited = false;
const guide = mount(Guide, { navigation: { goBack: () => { exited = true; } } });
input(guide, "Search help", "create folder");
pressText(guide, "How do I create a folder?");
assert.ok(text(guide.tree).includes("Folders & Splits"));
press(guide, "Back");
assert.equal(exited, false);
assert.equal(control(guide, "Search help").props.value, "create folder");
press(guide, "Clear search");
const splitLink = nodes(guide.tree).find(node => typeof node.type === "function" && node.type.name === "PracticeLink" && node.props.id === "split");
assert.ok(splitLink);
splitLink.props.onPress("split");
guide.render();
assert.ok(text(guide.tree).includes("Practice only"));
press(guide, "Reset practice");
assert.ok(nodes(guide.tree).some(node => node.props.key === "split-1"));
press(guide, "Back");
press(guide, "Back");
assert.equal(exited, true);
console.log("PASS guide search, internal back navigation and sandbox reset");
const Field = load(path.join(root, "src/components/NativeDateTimeField.tsx")).default;
native.Platform.OS = "android";
const selectedDates = [];
const field = mount(Field, { label: "Test date", value: null, onChange: value => selectedDates.push(value) });
press(field, "Test date");
press(field, "Test date");
assert.equal(pickerDialogs.length, 1);
pickerDialogs[0].onChange({ type: "dismissed" }, new Date());
assert.equal(selectedDates.length, 0);
press(field, "Test date");
const chosen = new Date(2026, 10, 3);
pickerDialogs[1].onChange({ type: "set" }, chosen);
assert.equal(selectedDates[0], chosen);
console.log("PASS Android date dialog ignores dismissal and repeated taps");
native.Platform.OS = "ios";
const iosValues = [];
const ios = mount(Field, { label: "Test time", mode: "time", value: chosen, onChange: value => iosValues.push(value) });
const picker = control(ios, "Test time");
assert.equal(picker.type, "NativePicker");
assert.equal(picker.props.display, "compact");
picker.props.onChange({ type: "dismissed" }, chosen);
assert.equal(iosValues.length, 0);
picker.props.onChange({ type: "set" }, chosen);
assert.equal(iosValues[0], chosen);
const optional = mount(Field, { label: "Resume date", value: chosen, optional: true, onChange: value => iosValues.push(value) });
press(optional, "Clear Resume date");
assert.equal(iosValues[1], null);
console.log("PASS iOS uses native compact picker and optional dates can be cleared");
const CustomAlert = load(path.join(root, "src/components/CustomAlert.tsx")).default;
const alertEvents = [];
const conflictAlert = mount(CustomAlert, {
  inline: true, visible: true, title: "Schedule Conflict",
  buttons: [{ text: "Cancel" }, { text: "Continue", onPress: () => alertEvents.push("create") }],
  onClose: () => alertEvents.push("close"),
});
assert.equal(conflictAlert.tree.type, "View");
nodes(conflictAlert.tree).find(node => node.type === "TouchableOpacity" && text(node) === "Continue").props.onPress();
assert.deepEqual(alertEvents, ["close", "create"]);
alertEvents.length = 0;
nodes(conflictAlert.tree).find(node => node.type === "TouchableOpacity" && text(node) === "Cancel").props.onPress();
assert.deepEqual(alertEvents, ["close"]);
assert.equal(mount(CustomAlert, { inline: true, visible: false, buttons: [], onClose() {} }).tree, null);
console.log("PASS inline conflict alert stays in its parent sheet and Cancel does not create");
const { beginScreenLoading, isScreenLoading } = load(path.join(root, "src/components/ScreenLoading.tsx"));
const finishFirst = beginScreenLoading();
const finishSecond = beginScreenLoading();
assert.equal(isScreenLoading(), true);
finishFirst();
assert.equal(isScreenLoading(), true);
finishFirst();
assert.equal(isScreenLoading(), true);
finishSecond();
assert.equal(isScreenLoading(), false);
const finishFailure = beginScreenLoading();
try { throw new Error("Read failed"); } catch {} finally { finishFailure(); }
assert.equal(isScreenLoading(), false);
console.log("PASS screen loading stays active until all operations finish and cleanup is idempotent");
const HistoryEditor = load(path.join(root, "src/components/HistorySetEditor.tsx")).default;
let cancelled = false;
const editor = mount(HistoryEditor, { set: { weight: "20", repsL: "5", repsR: "2" }, unilateral: true, unit: "kg", onSave: async () => {}, onCancel: () => { cancelled = true; } });
input(editor, "Right reps", "5");
assert.equal(control(editor, "Left reps").props.value, "5");
assert.equal(control(editor, "Right reps").props.value, "5");
input(editor, "Weight in kg", "1500");
input(editor, "Weight in kg", "15001");
assert.equal(control(editor, "Weight in kg").props.value, "1500");
input(editor, "Right reps", "100");
assert.equal(control(editor, "Right reps").props.value, "99");
pressText(editor, "Cancel");
assert.equal(cancelled, true);
console.log("PASS history set editor keeps sides separate and applies weight/rep limits");
const SessionEditor = load(path.join(root, "src/components/HistorySessionEditor.tsx")).default;
const sourceSession = { isKg: true, is_unilateral: true, showRpe: true, sets: [{ setLabel: "Set 1", source: { setIndex: 0 }, weight: "75", repsL: "5", repsR: "2", rpe: "" }] };
let sessionCancelled = false;
const sessionEditor = mount(SessionEditor, { session: sourceSession, onSave: async () => {}, onCancel: () => { sessionCancelled = true; } });
input(sessionEditor, "Set 1 RIGHT", "5");
input(sessionEditor, "Set 1 RPE", "8.5");
assert.equal(control(sessionEditor, "Set 1 LEFT").props.value, "5");
assert.equal(control(sessionEditor, "Set 1 RIGHT").props.value, "5");
assert.equal(sourceSession.sets[0].repsR, "2");
input(sessionEditor, "Set 1 KG", "15000");
assert.equal(control(sessionEditor, "Set 1 KG").props.value, "75");
pressText(sessionEditor, "Cancel");
assert.equal(sessionCancelled, true);
assert.equal(sourceSession.sets[0].rpe, "");
console.log("PASS session history drafts isolate edits, retain side values and cancel safely");
console.log("11 interaction tests passed; no storage/network dependencies loaded.");

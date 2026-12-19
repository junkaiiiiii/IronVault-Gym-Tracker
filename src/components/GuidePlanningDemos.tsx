import React, { useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView } from "react-native";
import { planningStyles as planner } from "../constants/planningStyles";
import { styles as live } from "../constants/globalStyles";
import { Ionicons } from "@expo/vector-icons";
import { LIMITS, limitText, sanitizeRepsInput, sanitizeSetWeightInput } from "../constants/limits";
import { Colors, Radius } from "../theme";
import { sanitizeRpeInput } from "../utils/rpe";
import { hasValidSetInputs } from "../utils/setCompletion";

type Day = "Rest" | "Upper" | "Lower";
const options: Day[] = ["Rest", "Upper", "Lower"];

// Practice has no account, persistence or navigation dependencies.
export function SplitPractice() {
  const [name, setName] = useState("My split");
  const [added, setAdded] = useState(false);
  const [days, setDays] = useState<Day[]>(Array(7).fill("Rest"));
  const [previewDay, setPreviewDay] = useState(0);
  const [active, setActive] = useState(false);
  return <View style={s.section}>
    <Text style={s.title}>Build a sample split</Text>
    <Text style={s.body}>Add sample templates to a folder, assign days, then preview Home. Your real split is unchanged.</Text>
    <Text style={s.label}>Folder name</Text>
    <TextInput accessibilityLabel="Practice folder name" value={name} onChangeText={value => setName(limitText(value, LIMITS.nameChars))} maxLength={LIMITS.nameChars} style={s.input} placeholder="My split" placeholderTextColor="#A1A1A6" />
    <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: added }} disabled={added} onPress={() => setAdded(true)} style={s.command}>
      <Ionicons name={added ? "checkmark" : "add"} size={20} color="#32D74B" />
      <Text style={s.body}>{added ? "Upper and Lower added to this sample folder" : "Add sample Upper and Lower templates"}</Text>
    </TouchableOpacity>
    {added && <>
      {days.map((day, index) => <View key={index} style={planner.splitEditDayCard}>
        <View style={planner.splitEditDayHeader}>
          <Text style={planner.splitEditDayNumber}>D{index + 1}</Text>
          <Text style={planner.splitEditDayCurrent} numberOfLines={1}>{day === "Rest" ? "Rest Day" : day}</Text>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {options.map(option => <TouchableOpacity key={option} accessibilityRole="radio" accessibilityLabel={`Day ${index + 1}: ${option}`} accessibilityState={{ selected: day === option }} style={[planner.assignmentChip, day === option && planner.assignmentChipActive]} onPress={() => setDays(current => current.map((value, i) => i === index ? option : value))}>
            {option === "Rest" && <Ionicons name="moon-outline" size={14} color={day === option ? "#000" : "#8E8E93"} style={{ marginRight: 6 }} />}
            <Text style={[planner.assignmentChipText, day === option && planner.assignmentChipTextActive]}>{option}</Text>
          </TouchableOpacity>)}
        </ScrollView>
      </View>)}
      <TouchableOpacity accessibilityRole="switch" accessibilityLabel="Activate sample split" accessibilityState={{ checked: active }} onPress={() => setActive(value => !value)} style={s.command}>
        <Ionicons name={active ? "checkbox" : "square-outline"} size={24} color="#32D74B" />
        <Text style={s.body}>Active split (practice only)</Text>
      </TouchableOpacity>
      <Text style={s.label}>Preview day</Text>
      <View style={s.options}>{days.map((_, index) => <TouchableOpacity key={index} accessibilityRole="radio" accessibilityLabel={`Preview day ${index + 1}`} accessibilityState={{ selected: previewDay === index }} onPress={() => setPreviewDay(index)} style={[s.previewDay, previewDay === index && s.selected]}>
        <Text style={[s.choiceText, previewDay === index && s.dark]}>D{index + 1}</Text>
      </TouchableOpacity>)}</View>
      <View style={s.preview}>
        <Text style={s.label}>HOME PREVIEW</Text>
        <Text style={s.title}>{!active ? "Free Training" : days[previewDay] === "Rest" ? "Rest Day" : days[previewDay]}</Text>
        {active && <Text style={s.body}>{name.trim() || "My split"} · D{previewDay + 1}</Text>}
      </View>
    </>}
    <Text style={s.body}>In the app: Templates → Folder → Edit Training Split. Normal splits can have 2–9 days; training blocks use seven-day weeks.</Text>
  </View>;
}

export function PlanPractice() {
  const [weight, setWeight] = useState("");
  const [reps, setReps] = useState("");
  const [target, setTarget] = useState("");
  const [preview, setPreview] = useState(false);
  const [actualWeight, setActualWeight] = useState("");
  const [actualReps, setActualReps] = useState("");
  const [actualRpe, setActualRpe] = useState("");
  const [checked, setChecked] = useState(false);
  const [message, setMessage] = useState("");
  return <View style={s.section}>
    <Text style={s.title}>Plan a sample session</Text>
    <Text style={s.body}>Bench Press · working set 1. Sample history is 60 kg × 8. Leave planned fields blank to see the difference.</Text>
    {!preview ? <>
      <View style={planner.planExercise}>
      <Text style={planner.planExerciseName}>Barbell Bench Press</Text>
      <View style={planner.planHeaderRow}>
        <Text style={planner.planSetHeader}>SET</Text>
        <Text style={planner.planColumnHeader}>WEIGHT (KG)</Text>
        <Text style={planner.planColumnHeader}>REPS</Text>
        <Text style={planner.planColumnHeader}>TARGET RPE</Text>
      </View>
      <View style={planner.planSetRow}>
      <Text style={planner.planSetNumber}>1</Text>
      <TextInput accessibilityLabel="Practice planned weight" keyboardType="decimal-pad" value={weight} onChangeText={value => setWeight(sanitizeSetWeightInput(value, weight))} placeholder="History" placeholderTextColor="#A1A1A6" style={planner.planInput} />
      <TextInput accessibilityLabel="Practice planned reps" keyboardType="number-pad" value={reps} onChangeText={value => setReps(sanitizeRepsInput(value))} placeholder="History" placeholderTextColor="#A1A1A6" style={planner.planInput} />
      <TextInput accessibilityLabel="Practice target RPE" keyboardType="decimal-pad" value={target} onChangeText={value => setTarget(sanitizeRpeInput(value, target))} placeholder="Optional" placeholderTextColor="#A1A1A6" style={planner.planInput} />
      </View>
      </View>
      <TouchableOpacity accessibilityRole="button" style={s.primary} onPress={() => { setActualWeight(weight || "60"); setActualReps(reps); setActualRpe(""); setChecked(false); setMessage(""); setPreview(true); }}>
        <Text style={s.primaryText}>Preview workout</Text>
      </TouchableOpacity>
    </> : <>
      <Text style={s.label}>WORKOUT PREVIEW</Text>
      <View style={live.exerciseCard}>
      <Text style={live.exerciseTitle}>Barbell Bench Press</Text>
      <View style={[live.tableRow, { marginTop: 20, gap: 6 }]}>
        {[["SET", 0.5], ["KG", 1], ["REPS", 1], ["RPE", 0.65], ["DONE", 0.5]].map(([label, flex]) => <Text key={String(label)} style={[planner.planColumnHeader, { flex: Number(flex) }]}>{label}</Text>)}
      </View>
      <View style={[live.tableRow, { gap: 6 }]}>
      <Text style={[live.setNumber, { flex: 0.5 }]}>1</Text>
      <TextInput accessibilityLabel="Preview actual weight" keyboardType="decimal-pad" value={actualWeight} onChangeText={value => { setActualWeight(sanitizeSetWeightInput(value, actualWeight)); setChecked(false); }} placeholder="60" placeholderTextColor="#A1A1A6" style={[live.setInput, { flex: 1, minWidth: 0 }]} />
      <TextInput accessibilityLabel="Preview actual reps" keyboardType="number-pad" value={actualReps} onChangeText={value => { setActualReps(sanitizeRepsInput(value)); setChecked(false); }} placeholder="8" placeholderTextColor="#A1A1A6" style={[live.setInput, { flex: 1, minWidth: 0 }]} />
      <TextInput accessibilityLabel="Preview actual RPE" keyboardType="decimal-pad" value={actualRpe} onChangeText={value => setActualRpe(sanitizeRpeInput(value, actualRpe))} placeholder={target || "Optional"} placeholderTextColor="#A1A1A6" style={[live.setInput, { flex: 0.65, minWidth: 0 }]} />
      <TouchableOpacity accessibilityRole="checkbox" accessibilityLabel="Complete preview set" accessibilityState={{ checked }} style={[checked ? live.checkOn : live.checkOff, { flex: 0.5 }]} onPress={() => {
        if (!hasValidSetInputs({}, { weight: actualWeight, reps: actualReps })) { setMessage("Enter positive weight and reps. Grey hints do not complete a set."); return; }
        setChecked(value => !value); setMessage("");
      }}>
        <Text style={live.checkIcon}>{checked ? "✓" : ""}</Text>
      </TouchableOpacity>
      </View>
      </View>
      <Text style={s.body}>White numbers are entered values. Grey text is a hint. Target RPE has not been recorded as actual effort.</Text>
      {!!message && <Text accessibilityLiveRegion="polite" style={s.feedback}>{message}</Text>}
      <TouchableOpacity accessibilityRole="button" style={s.primary} onPress={() => setPreview(false)}><Text style={s.primaryText}>Edit sample plan</Text></TouchableOpacity>
    </>}
  </View>;
}

const s = StyleSheet.create({
  section: { gap: 12, paddingVertical: 16 },
  title: { color: "#FFF", fontSize: 20, fontWeight: "700" },
  body: { color: "#BDBDC3", fontSize: 15, lineHeight: 22, flexShrink: 1 },
  label: { color: "#BDBDC3", fontSize: 13, fontWeight: "600" },
  input: { backgroundColor: Colors.surface, borderRadius: Radius.lg, borderWidth: 1, borderColor: Colors.border, color: Colors.text, fontSize: 17, padding: 12, minHeight: 48 },
  command: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingVertical: 8 },
  dayRow: { gap: 8, borderBottomWidth: 1, borderBottomColor: "#2C2C2E", paddingBottom: 10 },
  dayLabel: { color: "#FFF", fontSize: 15, fontWeight: "700" },
  options: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: { minHeight: 44, paddingVertical: 10, paddingHorizontal: 16, borderRadius: 8, backgroundColor: "#242426", alignItems: "center", justifyContent: "center" },
  choiceText: { color: "#FFF", fontSize: 15, fontWeight: "600" },
  selected: { backgroundColor: "#32D74B" },
  dark: { color: "#000" },
  previewDay: { minWidth: 44, minHeight: 44, padding: 10, alignItems: "center", justifyContent: "center", borderRadius: 8, backgroundColor: "#242426" },
  preview: { gap: 8, paddingVertical: 16, borderTopWidth: 1, borderTopColor: "#3A3A3C" },
  primary: { backgroundColor: "#32D74B", padding: 14, minHeight: 48, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  primaryText: { color: "#000", fontSize: 16, fontWeight: "700", textAlign: "center" },
  feedback: { color: "#32D74B", fontSize: 15, lineHeight: 22 },
});

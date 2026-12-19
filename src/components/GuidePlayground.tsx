import React, { useRef, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LIMITS, sanitizeRepsInput, sanitizeSetWeightInput } from "../constants/limits";
import { sanitizeRpeInput } from "../utils/rpe";
import { hasValidSetInputs } from "../utils/setCompletion";
import { styles as live } from "../constants/globalStyles";

type Set = { id: number; weight: string; reps: string; rpe: string; isWarmup: boolean; completed: boolean };
const initial = (): Set[] => [{ id: 1, weight: "60", reps: "", rpe: "", isWarmup: false, completed: false }];

// Practice never mounts the live workout controller or accesses persistence.
export default function GuidePlayground() {
  const [sets, setSets] = useState(initial);
  const nextId = useRef(2);
  const [showRpe, setShowRpe] = useState(false);
  const [autoCheck, setAutoCheck] = useState(false);
  const [finished, setFinished] = useState(false);
  const [message, setMessage] = useState("");
  const [removeId, setRemoveId] = useState<number | null>(null);
  const reset = () => {
    setSets(initial()); nextId.current = 2; setShowRpe(false); setAutoCheck(false);
    setFinished(false); setMessage(""); setRemoveId(null);
  };
  const update = (id: number, field: "weight" | "reps" | "rpe", text: string) => {
    if (finished) return;
    setSets(previous => previous.map(set => {
      if (set.id !== id) return set;
      const value = field === "weight" ? sanitizeSetWeightInput(text, set.weight) : field === "reps" ? sanitizeRepsInput(text) : sanitizeRpeInput(text, set.rpe);
      const updated = { ...set, [field]: value };
      return { ...updated, completed: set.completed && hasValidSetInputs({}, updated) };
    }));
  };
  const blur = (id: number) => {
    if (!autoCheck || finished || removeId !== null) return;
    setSets(previous => previous.map(set => set.id === id && hasValidSetInputs({}, set) ? { ...set, completed: true } : set));
  };
  const check = (id: number) => {
    if (finished) return;
    const set = sets.find(item => item.id === id);
    if (!set) return;
    if (!set.completed && !hasValidSetInputs({}, set)) { setMessage("Enter a weight and reps greater than zero to check this set."); return; }
    setSets(previous => previous.map(item => item.id === id ? { ...item, completed: !item.completed } : item));
    setMessage("");
  };
  const toggleType = (id: number) => {
    if (finished) return;
    const selected = sets.find(set => set.id === id);
    if (!selected) return;
    const warmup = !selected.isWarmup;
    const limit = warmup ? LIMITS.warmupSetsPerExercise : LIMITS.workingSetsPerExercise;
    if (sets.filter(set => set.isWarmup === warmup).length >= limit) { setMessage(`You can have up to ${limit} ${warmup ? "warm-up" : "working"} sets.`); return; }
    setSets(previous => previous.map(set => set.id === id ? { ...set, isWarmup: warmup } : set).sort((a, b) => Number(b.isWarmup) - Number(a.isWarmup) || a.id - b.id));
  };
  return <View style={styles.section}>
    <View style={styles.heading}>
      <Text style={styles.title}>Practice Workout</Text>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Reset practice workout" onPress={reset} style={styles.icon}><Ionicons name="refresh-outline" size={22} color="#32D74B" /></TouchableOpacity>
    </View>
    <Text style={styles.body}>Practice only. Nothing is saved. Tap a set number to switch to warm-up; hold it to delete.</Text>
    <View style={live.exerciseCard}>
      <Text style={live.exerciseTitle}>Barbell Bench Press</Text>
      <View style={[live.tableRow, { marginTop: 20, gap: 6 }]}>
        {[["SET", 0.5], ["KG", 1], ["REPS", 1], ...(showRpe ? [["RPE", 0.65]] : []), ["DONE", 0.5]].map(([label, flex]) => <Text key={String(label)} style={[styles.label, { flex: Number(flex) }]}>{label}</Text>)}
      </View>
      {sets.map((set, index) => {
        const suffix = set.id === 1 ? "" : ` ${set.id}`;
        const number = sets.slice(0, index + 1).filter(item => !item.isWarmup).length;
        return <View key={set.id} style={[live.tableRow, { gap: 6 }]}>
          <TouchableOpacity style={styles.setNumber} disabled={finished} accessibilityRole="button" accessibilityLabel={`Practice set ${set.id} type: ${set.isWarmup ? "warm-up" : "working"}`} accessibilityHint="Tap to change type. Long press to delete."
            onPress={() => toggleType(set.id)} onLongPress={() => {
              if (finished) return;
              if (sets.length <= 1) { setMessage("Keep at least one set in the practice workout."); return; }
              setRemoveId(set.id);
            }}>
            <Text style={[live.setNumber, set.isWarmup && styles.warmup]}>{set.isWarmup ? "W" : number}</Text>
          </TouchableOpacity>
          {(["weight", "reps", ...(showRpe ? ["rpe"] : [])] as ("weight" | "reps" | "rpe")[]).map(field => <TextInput key={field}
            accessibilityLabel={`${field === "weight" ? "Practice weight in kilograms" : field === "reps" ? "Practice reps" : "Practice RPE, optional"}${suffix}`}
            style={[live.setInput, { flex: field === "rpe" ? 0.65 : 1, minWidth: 0 }, set.isWarmup && styles.warmup]}
            keyboardType={field === "reps" ? "number-pad" : "decimal-pad"} keyboardAppearance="dark" selectTextOnFocus editable={!finished}
            value={set[field]} placeholder={field === "weight" ? "60" : "8"} placeholderTextColor="#48484A"
            onChangeText={text => update(set.id, field, text)} onBlur={() => blur(set.id)} />)}
          <TouchableOpacity accessibilityRole="checkbox" accessibilityLabel={`Complete practice set${suffix}`} accessibilityState={{ checked: set.completed, disabled: finished }} disabled={finished} onPress={() => check(set.id)}
            style={[set.completed ? live.checkOn : live.checkOff, { flex: 0.5 }, set.completed && set.isWarmup && { backgroundColor: "#FFD700" }]}>
            <Text style={live.checkIcon}>{set.completed ? "✓" : ""}</Text>
          </TouchableOpacity>
        </View>;
      })}
      {removeId !== null && <View style={styles.removal}>
        <Text style={styles.body}>Delete this practice set?</Text>
        <TouchableOpacity accessibilityRole="button" style={styles.icon} accessibilityLabel="Cancel practice set deletion" onPress={() => setRemoveId(null)}><Ionicons name="close" size={22} color="#FFF" /></TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" style={styles.icon} accessibilityLabel="Delete practice set" onPress={() => {
          if (!finished) setSets(previous => previous.length > 1 ? previous.filter(set => set.id !== removeId) : previous); setRemoveId(null);
        }}><Ionicons name="trash-outline" size={22} color="#FF453A" /></TouchableOpacity>
      </View>}
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Add practice set" disabled={finished} style={live.addSetRow} onPress={() => {
        if (finished) return;
        if (sets.length >= 3) { setMessage("Practice supports up to 3 sets, including warm-up sets."); return; }
        const id = nextId.current++;
        setSets(previous => previous.length >= 3 ? previous : [...previous, { id, weight: "", reps: "", rpe: "", completed: false, isWarmup: false }]);
      }}><Text style={live.addSetText}>+ Add Set</Text></TouchableOpacity>
    </View>
    {[{ label: "Auto Check Sets", value: autoCheck, change: () => setAutoCheck(value => !value) }, { label: "Show optional RPE in this demo", value: showRpe, change: () => setShowRpe(value => !value) }].map(toggle =>
      <TouchableOpacity key={toggle.label} accessibilityRole="switch" accessibilityLabel={toggle.label} disabled={finished} accessibilityState={{ checked: toggle.value, disabled: finished }} onPress={toggle.change} style={styles.toggle}>
        <Text style={styles.body}>{toggle.label}</Text><Ionicons name={toggle.value ? "checkbox" : "square-outline"} size={24} color="#32D74B" />
      </TouchableOpacity>)}
    <Text style={styles.body}>Auto Check Sets checks valid weight and reps when you leave the input. RPE is optional. These switches only affect practice.</Text>
    {!!message && <Text accessibilityLiveRegion="polite" style={styles.feedback}>{message}</Text>}
    <TouchableOpacity accessibilityRole="button" disabled={finished} style={[styles.finish, finished && { opacity: 0.65 }]} onPress={() => {
      if (!sets.length || sets.some(set => !set.completed || !hasValidSetInputs({}, set))) { setMessage("Fill in and check every set before finishing the practice workout."); return; }
      setFinished(true); setRemoveId(null); setMessage("Practice complete. Your real workout history has not changed.");
    }}><Text style={styles.finishText}>{finished ? "Practice complete" : "Finish practice workout"}</Text></TouchableOpacity>
  </View>;
}

const styles = StyleSheet.create({
  section: { paddingVertical: 20, gap: 12 },
  heading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  title: { color: "#FFF", fontSize: 20, fontWeight: "700", flex: 1 },
  icon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  body: { color: "#BDBDC3", fontSize: 14, lineHeight: 21, flexShrink: 1 },
  label: { color: "#8E8E93", fontSize: 11, fontWeight: "700", textAlign: "center" },
  setNumber: { flex: 0.5, minHeight: 44, alignItems: "center", justifyContent: "center" },
  warmup: { color: "#FFD700" },
  removal: { flexDirection: "row", alignItems: "center", gap: 8 },
  toggle: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  feedback: { color: "#32D74B", fontSize: 14, lineHeight: 21 },
  finish: { minHeight: 48, alignItems: "center", justifyContent: "center", backgroundColor: "#32D74B", borderRadius: 14, padding: 12 },
  finishText: { color: "#000", fontSize: 16, fontWeight: "800", textAlign: "center" },
});

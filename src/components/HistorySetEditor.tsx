import React, { useRef, useState } from "react";
import { ActivityIndicator, Text, TextInput, TouchableOpacity, View } from "react-native";
import { sanitizeRepsInput, sanitizeSetWeightInput } from "../constants/limits";

export default function HistorySetEditor({ set, unilateral, unit, onSave, onCancel }: {
  set: any; unilateral: boolean; unit: string; onSave: (values: any) => Promise<void>; onCancel: () => void;
}) {
  const [values, setValues] = useState({ weight: String(set.weight ?? ""), reps: String(set.reps ?? ""), repsL: String(set.repsL ?? ""), repsR: String(set.repsR ?? "") });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const fields = unilateral ? ["weight", "repsL", "repsR"] as const : ["weight", "reps"] as const;
  return <View style={{ width: "100%", paddingVertical: 12 }}>
    <View style={{ flexDirection: "row", gap: 8 }}>
      {fields.map((field) => <View key={field} style={{ flex: 1 }}>
        <Text style={{ color: "#8E8E93", textAlign: "center", fontSize: 11, fontWeight: "800", marginBottom: 8 }}>{field === "weight" ? unit.toUpperCase() : field === "repsL" ? "LEFT REPS" : field === "repsR" ? "RIGHT REPS" : "REPS"}</Text>
        <TextInput accessibilityLabel={field === "weight" ? `Weight in ${unit}` : field === "repsL" ? "Left reps" : field === "repsR" ? "Right reps" : "Reps"} editable={!busy} value={values[field]} keyboardType={field === "weight" ? "decimal-pad" : "number-pad"}
          onChangeText={(text) => setValues((current) => ({ ...current, [field]: field === "weight" ? sanitizeSetWeightInput(text, current[field]) : sanitizeRepsInput(text) }))}
          style={{ color: "white", backgroundColor: "#111", borderRadius: 8, padding: 12, textAlign: "center", fontSize: 16, fontWeight: "800" }} />
      </View>)}
    </View>
    {!!error && <Text accessibilityLiveRegion="polite" style={{ color: "#FF453A", marginTop: 8 }}>{error}</Text>}
    <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 20, marginTop: 12 }}>
      <TouchableOpacity disabled={busy} onPress={onCancel} style={{ padding: 10 }}><Text style={{ color: "#FFF", fontWeight: "800" }}>Cancel</Text></TouchableOpacity>
      <TouchableOpacity disabled={busy} style={{ padding: 10 }} onPress={async () => {
        if (saving.current) return;
        saving.current = true; setBusy(true); setError("");
        try { await onSave(values); } catch (error) { setError(error instanceof Error ? error.message : "Could not save. Please try again."); }
        finally { saving.current = false; setBusy(false); }
      }}>{busy ? <ActivityIndicator color="#32D74B" /> : <Text style={{ color: "#32D74B", fontWeight: "800" }}>Save Set</Text>}</TouchableOpacity>
    </View>
  </View>;
}

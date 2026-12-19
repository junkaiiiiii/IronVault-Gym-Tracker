import React, { useRef, useState } from "react";
import { ActivityIndicator, Text, TextInput, TouchableOpacity, View } from "react-native";
import { sanitizeRepsInput, sanitizeSetWeightInput } from "../constants/limits";
import { sanitizeRpeInput } from "../utils/rpe";

export default function HistorySessionEditor({ session, onSave, onCancel }: {
  session: any; onSave: (values: any[]) => Promise<void>; onCancel: () => void;
}) {
  const [draft, setDraft] = useState<any[]>(() => session.sets.map((set: any) => ({ ...set })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const fields = ["weight", ...(session.is_unilateral ? ["repsL", "repsR"] : ["reps"]), ...(session.showRpe ? ["rpe"] : [])];
  const label = (field: string) => ({ weight: session.isKg ? "KG" : "LBS", reps: "REPS", repsL: "LEFT", repsR: "RIGHT", rpe: "RPE" }[field]);
  return <View style={{ width: "100%" }}>
    <View style={{ flexDirection: "row", gap: 6, marginBottom: 8 }}>
      <Text style={{ width: 28, color: "#8E8E93", fontSize: 10, textAlign: "center" }}>SET</Text>
      {fields.map((field) => <Text key={field} style={{ flex: 1, color: "#8E8E93", fontSize: 10, fontWeight: "800", textAlign: "center" }}>{label(field)}</Text>)}
    </View>
    {draft.map((set, index) => <View key={set.source.setIndex} style={{ flexDirection: "row", gap: 6, alignItems: "center", marginBottom: 8 }}>
      <Text style={{ width: 28, color: set.isWarmup ? "#FFD700" : "#32D74B", textAlign: "center", fontWeight: "800" }}>{set.isWarmup ? "W" : set.setLabel.replace("Set ", "")}</Text>
      {fields.map((field) => <TextInput key={field} editable={!busy} accessibilityLabel={`${set.setLabel} ${label(field)}`} value={String(set[field] ?? "")} placeholder={field === "rpe" ? "-" : ""} placeholderTextColor="#8E8E93" keyboardType={field === "weight" || field === "rpe" ? "decimal-pad" : "number-pad"}
        style={{ flex: 1, minWidth: 0, paddingVertical: 12, paddingHorizontal: 2, borderRadius: 8, backgroundColor: "#111", color: "#FFF", textAlign: "center", fontSize: 15, fontWeight: "800" }}
        onChangeText={(value) => setDraft((current) => current.map((entry, i) => i !== index ? entry : { ...entry, [field]: field === "weight" ? sanitizeSetWeightInput(value, String(entry[field] ?? "")) : field === "rpe" ? sanitizeRpeInput(value, String(entry[field] ?? "")) : sanitizeRepsInput(value) }))} />)}
    </View>)}
    {!!error && <Text accessibilityLiveRegion="polite" style={{ color: "#FF453A" }}>{error}</Text>}
    <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 16 }}>
      <TouchableOpacity disabled={busy} onPress={onCancel} style={{ padding: 12 }}><Text style={{ color: "#FFF", fontWeight: "800" }}>Cancel</Text></TouchableOpacity>
      <TouchableOpacity disabled={busy} style={{ padding: 12 }} onPress={async () => {
        if (saving.current) return;
        saving.current = true; setBusy(true); setError("");
        try { await onSave(draft); } catch (error) { setError(error instanceof Error ? error.message : "Could not save. Try again."); }
        finally { saving.current = false; setBusy(false); }
      }}>{busy ? <ActivityIndicator color="#32D74B" /> : <Text style={{ color: "#32D74B", fontWeight: "800" }}>Save</Text>}</TouchableOpacity>
    </View>
  </View>;
}

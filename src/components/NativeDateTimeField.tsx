import React, { useEffect, useRef } from "react";
import { Alert, Keyboard, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";
import { pickerInitialDate } from "../utils/dateSelection";

type Props = {
  label: string;
  value: Date | null;
  mode?: "date" | "time";
  onChange: (value: Date | null) => void;
  minimumDate?: Date;
  maximumDate?: Date;
  optional?: boolean;
  emptyLabel?: string;
  active?: boolean;
  disabled?: boolean;
};

export default function NativeDateTimeField({ label, value, mode = "date", onChange, minimumDate, maximumDate, optional = false, emptyLabel = "Choose date", active = true, disabled = false }: Props) {
  const dialogOpen = useRef(false);
  const current = useRef({ active, disabled, onChange });
  current.current = { active, disabled, onChange };
  const dismiss = () => {
    if (Platform.OS === "android" && dialogOpen.current) {
      dialogOpen.current = false;
      void DateTimePickerAndroid.dismiss(mode).catch(() => {});
    }
  };
  useEffect(() => {
    current.current.active = active;
    if (!active || disabled) dismiss();
    return () => { current.current.active = false; dismiss(); };
  }, [active, disabled, mode]);

  if (!active) return null;
  const initial = pickerInitialDate(value, mode, minimumDate, maximumDate);
  const open = () => {
    if (disabled || dialogOpen.current) return;
    Keyboard.dismiss();
    if (Platform.OS === "ios") {
      // Optional dates start unset; selecting a default only edits the parent draft.
      onChange(initial);
      return;
    }
    dialogOpen.current = true;
    try {
      DateTimePickerAndroid.open({
        value: initial, mode, display: "default",
        ...(mode === "date" ? { minimumDate, maximumDate } : {}),
        onChange: (event, selected) => {
          dialogOpen.current = false;
          if (current.current.active && !current.current.disabled && event.type === "set" && selected) current.current.onChange(selected);
        },
        onError: () => { dialogOpen.current = false; Alert.alert("Picker unavailable", "Please reopen this screen and try again."); },
      });
    } catch {
      dialogOpen.current = false;
      Alert.alert("Picker unavailable", "Please use a build with the date picker installed.");
    }
  };
  return <View style={styles.container}>
    <View style={styles.field}>
      {Platform.OS === "ios" && value ? (
        <DateTimePicker
          accessibilityLabel={label}
          value={initial}
          mode={mode}
          display="compact"
          themeVariant="dark"
          accentColor="#32D74B"
          disabled={disabled}
          {...(mode === "date" ? { minimumDate, maximumDate } : {})}
          onChange={(event, selected) => { if (!disabled && event.type === "set" && selected) onChange(selected); }}
          style={styles.iosPicker}
        />
      ) : (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={open} style={styles.button}>
          <Ionicons name={mode === "date" ? "calendar-outline" : "time-outline"} size={21} color="#32D74B" />
          <Text style={styles.text}>{value ? mode === "date" ? value.toLocaleDateString() : value.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : emptyLabel}</Text>
        </TouchableOpacity>
      )}
    </View>
    {optional && value && <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Clear ${label}`} disabled={disabled} style={styles.clear} onPress={() => { dismiss(); onChange(null); }}>
      <Ionicons name="close-circle-outline" size={23} color="#BDBDC3" />
    </TouchableOpacity>}
  </View>;
}

const styles = StyleSheet.create({
  container: { flexDirection: "row", alignItems: "center", gap: 4 },
  field: { flex: 1, minWidth: 0, minHeight: 48, backgroundColor: "#2C2C2E", borderRadius: 8, justifyContent: "center", paddingHorizontal: 4 },
  button: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, padding: 10 },
  text: { flex: 1, color: "#FFF", fontSize: 16 },
  iosPicker: { minHeight: 48, alignSelf: "stretch" },
  clear: { width: 44, height: 48, alignItems: "center", justifyContent: "center" },
});

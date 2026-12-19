import AsyncStorage from "@react-native-async-storage/async-storage";

export const readAdvancedFeaturesEnabled = async (uid?: string | null) => {
  if (!uid) return false;
  const stored = await AsyncStorage.getItem(`@advanced_features_enabled_${uid}`);
  if (stored !== null) return stored === "true";
  // Preserve opt-ins from versions that predate the master setting.
  const values = await AsyncStorage.multiGet([
    `@rpe_tracking_enabled_${uid}`,
    `@next_session_notes_enabled_${uid}`,
  ]);
  return values.some(([, value]) => value === "true");
};

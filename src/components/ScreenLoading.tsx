import React, { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { ActivityIndicator, Alert, Text, TouchableOpacity, View } from "react-native";
import { useIsFocused } from "@react-navigation/native";

const listeners = new Set<() => void>();
const pending = new Set<symbol>();
let escaped = false;
let slow = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let snapshot = { busy: false, slow: false };
const publish = () => {
  snapshot = { busy: pending.size > 0 && !escaped, slow };
  listeners.forEach((listener) => listener());
};
export const isScreenLoading = () => snapshot.busy;
export const beginScreenLoading = () => {
  const token = Symbol();
  if (!pending.size) {
    escaped = false;
    slow = false;
    timer = setTimeout(() => { slow = true; publish(); }, 8000);
  }
  pending.add(token);
  publish();
  return () => {
    pending.delete(token);
    if (!pending.size) { clearTimeout(timer); slow = false; }
    publish();
  };
};

// Keep the operation guarded even if the user dismisses its visual barrier.
export function useScreenLoad(action: () => Promise<void>, blocking = true) {
  const focused = useIsFocused();
  const actionRef = useRef(action);
  actionRef.current = action;
  const blockingRef = useRef(blocking);
  blockingRef.current = blocking;
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const running = useRef(false);
  const release = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!focused) { release.current?.(); release.current = null; }
    return () => { release.current?.(); release.current = null; };
  }, [focused]);
  return useCallback(async () => {
    if (running.current) return;
    running.current = true;
    const finish = focusedRef.current && blockingRef.current ? beginScreenLoading() : () => {};
    release.current = finish;
    try {
      await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      await actionRef.current();
    } catch (error) {
      console.warn("Screen refresh failed; existing data retained", error);
      if (focusedRef.current) Alert.alert("Could Not Refresh", "Some data could not be loaded. Please return to this tab to try again.");
    } finally {
      finish();
      release.current = null;
      running.current = false;
    }
  }, []);
}

export default function ScreenLoading() {
  const state = useSyncExternalStore(
    useCallback((listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, []),
    () => snapshot,
  );
  if (!state.busy) return null;
  return <View accessibilityViewIsModal style={{ position: "absolute", inset: 0, zIndex: 99999, elevation: 99999, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center" }}>
    <ActivityIndicator size="large" color="#32D74B" />
    <Text accessibilityLiveRegion="polite" style={{ color: "#FFF", fontSize: 15, fontWeight: "800", textAlign: "center", marginTop: 12 }}>Loading...</Text>
    {state.slow && <TouchableOpacity onPress={() => { escaped = true; publish(); }} style={{ padding: 16 }}>
      <Text style={{ color: "#32D74B", fontSize: 15, fontWeight: "800", textAlign: "center" }}>Keep browsing</Text>
    </TouchableOpacity>}
  </View>;
}

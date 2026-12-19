import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { guideTopics, GuideTask, searchGuide } from "../constants/guideContent";
import GuidePlayground from "./GuidePlayground";
import { PlanPractice, SplitPractice } from "./GuidePlanningDemos";

type Demo = "workout" | "split" | "plan";
const topicIcons: Record<string, keyof typeof Ionicons.glyphMap> = {
  setup: "business-outline", workouts: "barbell-outline", templates: "clipboard-outline",
  splits: "folder-outline", exercises: "search-outline", history: "stats-chart-outline",
  advanced: "options-outline", data: "cloud-upload-outline",
};
const demos: Record<Demo, { title: string; icon: keyof typeof Ionicons.glyphMap }> = {
  workout: { title: "Log a set", icon: "checkmark-circle-outline" },
  split: { title: "Build a split", icon: "calendar-outline" },
  plan: { title: "Plan a session", icon: "create-outline" },
};

export default function OnboardingGuide({ navigation }: any) {
  const [query, setQuery] = useState("");
  const [topicId, setTopicId] = useState<string | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [demo, setDemo] = useState<Demo | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const scroll = useRef<ScrollView>(null);
  const topic = guideTopics.find(item => item.id === topicId);
  const results = useMemo(() => searchGuide(query), [query]);
  const searching = query.trim().length > 0;
  const goBack = useCallback(() => {
    Keyboard.dismiss();
    if (demo) setDemo(null);
    else if (topicId) { setTopicId(null); setTaskId(null); }
    else if (query) setQuery("");
    else navigation.goBack();
  }, [demo, topicId, query, navigation]);

  useEffect(() => {
    navigation.setOptions?.({ gestureEnabled: !topicId && !demo && !query });
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!topicId && !demo && !query) return false;
      goBack(); return true;
    });
    return () => { subscription.remove(); navigation.setOptions?.({ gestureEnabled: true }); };
  }, [navigation, topicId, demo, query, goBack]);

  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [topicId, demo, resetKey]);

  const openTask = (id: string, selected?: string) => {
    Keyboard.dismiss(); setTopicId(id); setTaskId(selected || null);
  };
  const openDemo = (id: Demo) => { Keyboard.dismiss(); setDemo(id); };
  return (
    <SafeAreaView style={s.screen} edges={["top", "left", "right", "bottom"]}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back" onPress={goBack} style={s.iconButton}>
          <Ionicons name="chevron-back" size={25} color="#FFF" />
        </TouchableOpacity>
        <Text accessibilityRole="header" style={s.headerTitle}>{demo ? "Practice" : topic?.title || "IronVault Guide"}</Text>
        {demo ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Reset practice" onPress={() => { Keyboard.dismiss(); setResetKey(value => value + 1); }} style={s.iconButton}>
          <Ionicons name="refresh-outline" size={23} color="#32D74B" />
        </TouchableOpacity> : <View style={s.iconButton} />}
      </View>
      <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView ref={scroll} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {demo ? <>
            <Text style={s.notice}>Practice only. Nothing is saved or synced.</Text>
            <View key={`${demo}-${resetKey}`}>
              {demo === "workout" ? <GuidePlayground /> : demo === "split" ? <SplitPractice /> : <PlanPractice />}
            </View>
            <TouchableOpacity accessibilityRole="button" style={s.textButton} onPress={() => { Keyboard.dismiss(); setDemo(null); }}><Text style={s.link}>Back to guide</Text></TouchableOpacity>
          </> : topic ? <>
            {topic.id === "advanced" && <Text style={s.notice}>Optional tools. Enable Advanced Features in Settings to use them. Reading this guide does not change your settings.</Text>}
            {taskId && <TouchableOpacity accessibilityRole="button" style={s.textButton} onPress={() => setTaskId(null)}><Text style={s.link}>Show all questions</Text></TouchableOpacity>}
            {(taskId ? topic.tasks.filter(task => task.id === taskId) : topic.tasks).map(task => <TaskAnswer key={task.id} task={task} initiallyOpen={task.id === taskId} />)}
            {topic.id === "workouts" && <PracticeLink id="workout" onPress={openDemo} />}
            {topic.id === "splits" && <PracticeLink id="split" onPress={openDemo} />}
            {topic.id === "advanced" && <PracticeLink id="plan" onPress={openDemo} />}
          </> : <>
            <View style={s.search}>
              <Ionicons name="search-outline" size={21} color="#BDBDC3" />
              <TextInput accessibilityLabel="Search help" style={s.searchInput} value={query} onChangeText={setQuery} placeholder="Search help" placeholderTextColor="#A1A1A6" autoCorrect={false} returnKeyType="search" onSubmitEditing={Keyboard.dismiss} />
              {!!query && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery("")} style={s.iconButton}><Ionicons name="close-circle" size={21} color="#BDBDC3" /></TouchableOpacity>}
            </View>
            {searching ? <>
              <Text accessibilityLiveRegion="polite" style={s.muted}>{results.length ? `${results.length} matching questions` : "No matching questions. Try gym, folder, weight, rest or backup."}</Text>
              {results.map(({ topic: resultTopic, task }) => <TouchableOpacity key={task.id} accessibilityRole="button" style={s.row} onPress={() => openTask(resultTopic.id, task.id)}>
                <View style={s.flex}><Text style={s.rowTitle}>{task.question}</Text><Text style={s.muted}>{resultTopic.title}</Text></View>
                <Ionicons name="chevron-forward" size={19} color="#BDBDC3" />
              </TouchableOpacity>)}
            </> : <>
              <View style={s.quickStart}>
                <Text accessibilityRole="header" style={s.sectionTitle}>Your first workout</Text>
                <Text style={s.body}>1. Add your gym in Settings.</Text>
                <Text style={s.body}>2. Start a workout and add exercises.</Text>
                <Text style={s.body}>3. Log sets, check them, then finish.</Text>
                <Text style={s.muted}>Templates and advanced features are optional.</Text>
                <TouchableOpacity accessibilityRole="button" onPress={() => openTask("workouts", "start")} style={s.textButton}><Text style={s.link}>Show the steps</Text></TouchableOpacity>
              </View>
              {guideTopics.map(item => <TouchableOpacity key={item.id} accessibilityRole="button" style={s.row} onPress={() => openTask(item.id)}>
                <Ionicons name={topicIcons[item.id]} size={23} color={item.id === "advanced" ? "#64D2FF" : "#32D74B"} />
                <Text style={[s.rowTitle, s.flex]}>{item.title}</Text>
                <Ionicons name="chevron-forward" size={19} color="#BDBDC3" />
              </TouchableOpacity>)}
              <Text accessibilityRole="header" style={[s.sectionTitle, { marginTop: 20 }]}>Try it with sample data</Text>
              {(Object.keys(demos) as Demo[]).map(id => <PracticeLink key={id} id={id} onPress={openDemo} />)}
            </>}
          </>}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function TaskAnswer({ task, initiallyOpen }: { task: GuideTask; initiallyOpen: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  return <View style={s.answer}>
    <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(value => !value)} style={s.row}>
      <Text style={[s.rowTitle, s.flex]}>{task.question}</Text>
      <Ionicons name={open ? "chevron-up" : "chevron-down"} size={20} color="#BDBDC3" />
    </TouchableOpacity>
    {open && <View style={s.steps}>
      <Text style={s.path}>{task.path}</Text>
      {task.steps.map((step, index) => <Text key={step} style={s.body}>{index + 1}. {step}</Text>)}
      {task.note && <Text style={s.note}>{task.note}</Text>}
    </View>}
  </View>;
}

function PracticeLink({ id, onPress }: { id: Demo; onPress: (id: Demo) => void }) {
  const item = demos[id];
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Practice: ${item.title}`} onPress={() => onPress(id)} style={s.row}>
    <Ionicons name={item.icon} size={23} color="#64D2FF" />
    <Text style={[s.rowTitle, s.flex]}>{item.title}</Text>
    <Ionicons name="play-circle-outline" size={23} color="#64D2FF" />
  </TouchableOpacity>;
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#000" },
  flex: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#2C2C2E", gap: 8 },
  headerTitle: { flex: 1, fontSize: 20, color: "#FFF", fontWeight: "700", textAlign: "center" },
  iconButton: { width: 44, height: 44, justifyContent: "center", alignItems: "center" },
  content: { padding: 20, paddingBottom: 40, width: "100%", maxWidth: 720, alignSelf: "center" },
  search: { flexDirection: "row", alignItems: "center", backgroundColor: "#1C1C1E", borderRadius: 8, paddingLeft: 12, marginBottom: 16, gap: 8 },
  searchInput: { flex: 1, minWidth: 0, minHeight: 48, paddingVertical: 12, color: "#FFF", fontSize: 16 },
  quickStart: { gap: 8, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: "#2C2C2E" },
  sectionTitle: { color: "#FFF", fontSize: 18, fontWeight: "700", marginBottom: 8 },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: "#2C2C2E" },
  rowTitle: { color: "#FFF", fontSize: 16, lineHeight: 23, fontWeight: "600", flexShrink: 1 },
  body: { color: "#E2E2E7", fontSize: 15, lineHeight: 23 },
  muted: { color: "#BDBDC3", fontSize: 14, lineHeight: 21 },
  textButton: { minHeight: 44, justifyContent: "center", paddingVertical: 10 },
  link: { color: "#32D74B", fontSize: 15, fontWeight: "600" },
  answer: { paddingBottom: 4 },
  steps: { gap: 12, paddingVertical: 16 },
  path: { color: "#64D2FF", fontSize: 14, lineHeight: 21 },
  note: { color: "#BDBDC3", fontSize: 14, lineHeight: 22, borderLeftWidth: 2, borderLeftColor: "#32D74B", paddingLeft: 12 },
  notice: { color: "#BDBDC3", fontSize: 14, lineHeight: 22, paddingVertical: 12 },
});

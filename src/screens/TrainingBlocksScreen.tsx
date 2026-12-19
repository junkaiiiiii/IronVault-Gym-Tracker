import React, { useCallback, useMemo, useRef, useState } from "react";
import NativeDateTimeField from "../components/NativeDateTimeField";
import { planningStyles } from "../constants/planningStyles";
import { formatExerciseDisplayName } from "../utils/helpers";
import { earliestBlockStartDate, localDayDate } from "../utils/dateSelection";
import { readAdvancedFeaturesEnabled } from "../utils/advancedFeatures";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect } from "@react-navigation/native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import BlockingOverlay from "../components/BlockingOverlay";
import CustomAlert from "../components/CustomAlert";
import { auth } from "../config/firebaseConfig";
import { LIMITS, cleanLimitedText, sanitizeRepsInput, sanitizeSetWeightInput } from "../constants/limits";
import { Colors } from "../theme";
import { formatRpeValue, sanitizeRpeInput } from "../utils/rpe";
import { syncSettingsToCloud } from "../utils/firebaseSync";
import {
  TrainingBlock,
  TrainingBlockDay,
  TrainingBlockDeloadMode,
  addLocalDays,
  createTrainingBlock,
  countPlannedWeights,
  blockDayIsGrey,
  hasCompletedBlockDay,
  undoBlockScheduleChange,
  deleteTrainingBlock,
  findCurrentTrainingBlockOccurrence,
  findTrainingBlockConflicts,
  formatTrainingBlockDate,
  getLocalDateKey,
  getTrainingBlockOccurrence,
  getTrainingBlockWorkoutContext,
  loadTrainingBlocks,
  parseLocalDateInput,
  pauseTrainingBlock,
  prepareTrainingBlocksForToday,
  regenerateTrainingBlockWeek,
  resumeTrainingBlock,
  saveTrainingBlocks,
  startOfLocalDay,
  updateTrainingBlockDay,
} from "../utils/trainingBlocks";

const GREEN = Colors.accent;
const CARD = Colors.card;
const SURFACE = Colors.surface;
const BORDER = Colors.border;
const MUTED = Colors.textMuted;

type SourceDay = {
  dayNumber: number;
  type: "rest" | "template";
  templateId?: string | null;
  label?: string;
};

const createEmptyDays = (): SourceDay[] =>
  Array.from({ length: 7 }, (_, index) => ({
    dayNumber: index + 1,
    type: "rest",
    templateId: null,
    label: "Rest",
  }));

const formatStatus = (block: TrainingBlock) => {
  if (block.status === "paused") return "Paused";
  if (block.status === "disabled") return "Disabled";
  if (block.startDate > startOfLocalDay(Date.now())) return "Scheduled";
  return "Active";
};

const getStatusColor = (block: TrainingBlock) => {
  if (block.status === "paused") return "#FF9F0A";
  if (block.status === "disabled") return MUTED;
  if (block.startDate > startOfLocalDay(Date.now())) return "#0A84FF";
  return GREEN;
};

export default function TrainingBlocksScreen({ navigation, route }: any) {
  const uid = auth.currentUser?.uid;
  const insets = useSafeAreaInsets();
  const [blocks, setBlocks] = useState<TrainingBlock[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const startingWorkoutRef = useRef(false);
  const [templates, setTemplates] = useState<any[]>([]);
  const [folders, setFolders] = useState<any[]>([]);
  const [metric, setMetric] = useState<"KG" | "LBS">("KG");
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(
    route.params?.blockId || null,
  );
  const [selectedWeek, setSelectedWeek] = useState(1);
  const browsingSelection = useRef({ blockId: selectedBlockId, week: selectedWeek });
  const hasLoadedSelection = useRef(false);
  browsingSelection.current = { blockId: selectedBlockId, week: selectedWeek };
  const [loading, setLoading] = useState(true);
  const [blockingMessage, setBlockingMessage] = useState("");
  const [createVisible, setCreateVisible] = useState(false);
  const [templatePickerDay, setTemplatePickerDay] = useState<number | null>(null);
  const [plannerDay, setPlannerDay] = useState<TrainingBlockDay | null>(null);
  const [plannerWeek, setPlannerWeek] = useState<number | null>(null);
  const [resumeVisible, setResumeVisible] = useState(false);
  const [resumeWeek, setResumeWeek] = useState("1");
  const [resumeDay, setResumeDay] = useState("1");
  const [resumeDate, setResumeDate] = useState(getLocalDateKey());
  const [resumeTargetId, setResumeTargetId] = useState<string | null>(null);
  const [resumeConflict, setResumeConflict] = useState<{ block: TrainingBlock; ids: string[]; date: number } | null>(null);
  const [pauseVisible, setPauseVisible] = useState(false);
  const [pauseTargetId, setPauseTargetId] = useState<string | null>(null);
  const [pauseResumeDate, setPauseResumeDate] = useState("");
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [deloadTargetWeek, setDeloadTargetWeek] = useState<number | null>(null);
  const [pendingConflictBlock, setPendingConflictBlock] =
    useState<TrainingBlock | null>(null);
  const [conflictIds, setConflictIds] = useState<string[]>([]);
  const [repeatChange, setRepeatChange] = useState<{ id: string; repeat: boolean } | null>(null);
  const [info, setInfo] = useState({ visible: false, title: "", message: "" });

  const [draftName, setDraftName] = useState("New Training Block");
  const [draftStartDate, setDraftStartDate] = useState(getLocalDateKey());
  const [draftWeekCount, setDraftWeekCount] = useState(4);
  const [draftDeloadWeeks, setDraftDeloadWeeks] = useState<number[]>([4]);
  const [draftDeloadMode, setDraftDeloadMode] =
    useState<TrainingBlockDeloadMode>("reduceSets");
  const [draftSourceFolderId, setDraftSourceFolderId] = useState<string | null>(
    null,
  );
  const [draftDays, setDraftDays] = useState<SourceDay[]>(createEmptyDays());
  const blockingRef = useRef(false);

  const selectedBlock = useMemo(
    () => blocks.find((block) => block.id === selectedBlockId) || null,
    [blocks, selectedBlockId],
  );
  const selectedWeekData = selectedBlock?.weeks.find(
    (week) => week.weekNumber === selectedWeek,
  );
  const currentOccurrence = useMemo(
    () => findCurrentTrainingBlockOccurrence(blocks),
    [blocks],
  );

  const showInfo = (title: string, message: string) =>
    setInfo({ visible: true, title, message });

  const clearReplacedSplit = async (nextBlocks: TrainingBlock[]) => {
    if (!uid || !findCurrentTrainingBlockOccurrence(nextBlocks)) return;
    const key = `@active_split_folder_${uid}`;
    if (!(await AsyncStorage.getItem(key))) return;
    await AsyncStorage.removeItem(key);
    syncSettingsToCloud({ activeSplitFolderId: null }).catch((error) =>
      console.log("Active split cloud sync delayed", error),
    );
  };

  const load = useCallback(async () => {
    if (!uid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      if (!(await readAdvancedFeaturesEnabled(uid))) {
        navigation.goBack();
        return;
      }
      const [storedBlocks, rawTemplates, rawFolders, storedMetric] =
        await Promise.all([
          loadTrainingBlocks(uid),
          AsyncStorage.getItem(`@workout_templates_${uid}`),
          AsyncStorage.getItem(`@workout_folders_${uid}`),
          AsyncStorage.getItem(`@user_metric_${uid}`),
        ]);
      const prepared = await prepareTrainingBlocksForToday(storedBlocks);
      const rawHistory = await AsyncStorage.getItem(`@workout_history_${uid}`);
      const parsedHistory = rawHistory ? JSON.parse(rawHistory) : [];
      setHistory(Array.isArray(parsedHistory) ? parsedHistory : []);
      await clearReplacedSplit(prepared);
      let templateList: any[] = [];
      let folderList: any[] = [];
      try {
        templateList = rawTemplates ? JSON.parse(rawTemplates) : [];
      } catch {
        templateList = [];
      }
      try {
        folderList = rawFolders ? JSON.parse(rawFolders) : [];
      } catch {
        folderList = [];
      }
      setBlocks(prepared);
      setTemplates(Array.isArray(templateList) ? templateList.filter(Boolean) : []);
      setFolders(Array.isArray(folderList) ? folderList.filter(Boolean) : []);
      setMetric(storedMetric === "LBS" ? "LBS" : "KG");

      const requestedId = route.params?.blockId;
      const preferred =
        prepared.find((block) => block.id === browsingSelection.current.blockId) ||
        prepared.find((block) => block.id === requestedId) ||
        findCurrentTrainingBlockOccurrence(prepared)?.block ||
        prepared.find((block) => block.status === "scheduled") ||
        prepared[0] ||
        null;
      if (preferred) {
        setSelectedBlockId(preferred.id);
        const occurrence = getTrainingBlockOccurrence(preferred);
        setSelectedWeek(hasLoadedSelection.current && browsingSelection.current.blockId === preferred.id
          ? Math.min(browsingSelection.current.week, preferred.weekCount)
          : occurrence?.weekNumber || 1);
        hasLoadedSelection.current = true;
      } else {
        setSelectedBlockId(null);
      }
      if (route.params?.create) {
        resetDraft();
        setCreateVisible(true);
        navigation.setParams({ create: undefined });
      }
    } catch (error) {
      console.log("Unable to load training blocks", error);
      showInfo("Could Not Load", "Your training blocks could not be loaded. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [route.params?.blockId, route.params?.create, uid]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const persist = async (nextBlocks: TrainingBlock[], message = "Saving...") => {
    if (blockingRef.current) return null;
    blockingRef.current = true;
    setBlockingMessage(message);
    try {
      const prepared = await prepareTrainingBlocksForToday(nextBlocks);
      const saved = await saveTrainingBlocks(prepared);
      await clearReplacedSplit(saved);
      setBlocks(saved);
      return saved;
    } catch (error) {
      console.log("Unable to save training block", error);
      showInfo(
        "Could Not Save",
        "Your changes could not be saved. Nothing was removed, so please try again.",
      );
      return null;
    } finally {
      blockingRef.current = false;
      setBlockingMessage("");
    }
  };

  const resetDraft = () => {
    setDraftName("New Training Block");
    setDraftStartDate(getLocalDateKey());
    setDraftWeekCount(4);
    setDraftDeloadWeeks([4]);
    setDraftDeloadMode("reduceSets");
    setDraftSourceFolderId(null);
    setDraftDays(createEmptyDays());
  };

  const openCreate = () => {
    resetDraft();
    setCreateVisible(true);
  };

  const selectSourceFolder = (folder: any) => {
    if (Number(folder?.cycleLength || 7) > 7) {
      showInfo(
        "Seven-Day Blocks",
        "This split has more than seven days. Training blocks use D1-D7, so assign the seven days manually instead.",
      );
      return;
    }
    setDraftSourceFolderId(folder.id);
    const days = Array.from({ length: 7 }, (_, index) => {
      const dayNumber = index + 1;
      const source = Array.isArray(folder?.days)
        ? folder.days.find((day: any) => Number(day?.dayNumber) === dayNumber)
        : null;
      const template = templates.find(
        (item) => String(item.id) === String(source?.templateId),
      );
      if (source?.type === "template" && template) {
        return {
          dayNumber,
          type: "template" as const,
          templateId: template.id,
          label: template.name,
        };
      }
      return {
        dayNumber,
        type: "rest" as const,
        templateId: null,
        label: "Rest",
      };
    });
    setDraftDays(days);
  };

  const setDraftDayTemplate = (template: any | null) => {
    if (!templatePickerDay) return;
    setDraftDays((current) =>
      current.map((day) =>
        day.dayNumber !== templatePickerDay
          ? day
          : template
            ? {
                dayNumber: day.dayNumber,
                type: "template",
                templateId: template.id,
                label: template.name,
              }
            : {
                dayNumber: day.dayNumber,
                type: "rest",
                templateId: null,
                label: "Rest",
              },
      ),
    );
    setTemplatePickerDay(null);
  };

  const commitNewBlock = async (
    candidate: TrainingBlock,
    conflictingIds: string[] = [],
  ) => {
    const nextExisting = blocks.map((block) =>
      (candidate.startDate <= startOfLocalDay(Date.now()) &&
        (block.status === "active" || block.status === "paused")) ||
      (conflictingIds.includes(block.id) && block.startDate >= candidate.startDate)
        ? { ...block, status: "disabled" as const, updatedAt: Date.now() }
        : block,
    );
    const saved = await persist([...nextExisting, candidate], "Creating block...");
    if (!saved) return null;
    setCreateVisible(false);
    setPendingConflictBlock(null);
    setConflictIds([]);
    setSelectedBlockId(candidate.id);
    setSelectedWeek(getTrainingBlockOccurrence(candidate)?.weekNumber || 1);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    showInfo(
      "Training Block Created",
      `${candidate.name} begins ${formatTrainingBlockDate(candidate.startDate)}. Its week templates are independent from your originals.`,
    );
    return saved;
  };

  const createBlock = async () => {
    if (blockingRef.current) return;
    if (blocks.length >= 20) {
      showInfo(
        "Training Block Limit Reached",
        "Delete an older training block before creating another one.",
      );
      return;
    }
    const finalName = cleanLimitedText(draftName, LIMITS.nameChars);
    if (!finalName) {
      showInfo("Name Required", "Give this training block a name.");
      return;
    }
    if (
      blocks.some(
        (block) => block.name.trim().toLowerCase() === finalName.toLowerCase(),
      )
    ) {
      showInfo("Name Taken", "Use a different name for this training block.");
      return;
    }
    const startDate = parseLocalDateInput(draftStartDate);
    if (!startDate || startDate < earliestBlockStartDate(draftWeekCount).getTime()) {
      showInfo(
        "Check Start Date",
        `Choose ${formatTrainingBlockDate(earliestBlockStartDate(draftWeekCount).getTime())} or later for a ${draftWeekCount}-week block.`,
      );
      return;
    }
    if (!draftDays.some((day) => day.type === "template" && day.templateId)) {
      showInfo("No Training Days", "Assign at least one template to D1-D7.");
      return;
    }
    const candidate = createTrainingBlock({
      name: finalName,
      startDate,
      weekCount: draftWeekCount,
      deloadWeeks: draftDeloadWeeks,
      deloadMode: draftDeloadMode,
      repeat: true,
      unit: metric,
      sourceDays: draftDays,
      templates,
    });
    const conflicts = findTrainingBlockConflicts(blocks, candidate);
    if (conflicts.length > 0) {
      setPendingConflictBlock(candidate);
      setConflictIds(conflicts.map((block) => block.id));
      return;
    }
    await commitNewBlock(candidate);
  };

  const updateBlock = async (
    blockId: string,
    updater: (block: TrainingBlock) => TrainingBlock,
    message = "Saving block...",
  ) => {
    return persist(
      blocks.map((block) => (block.id === blockId ? updater(block) : block)),
      message,
    );
  };

  const openPlanner = (day: TrainingBlockDay) => {
    setPlannerDay(JSON.parse(JSON.stringify(day)));
    setPlannerWeek(selectedWeek);
  };

  const savePlanner = async () => {
    if (!selectedBlock || !plannerDay || plannerWeek === null) return;
    const nextDay = {
      ...plannerDay,
      label:
        cleanLimitedText(plannerDay.label, LIMITS.nameChars) ||
        plannerDay.template?.name ||
        `Day ${plannerDay.dayNumber}`,
    };
    const saved = await updateBlock(
      selectedBlock.id,
      (block) =>
        updateTrainingBlockDay(
          block,
          plannerWeek,
          nextDay.dayNumber,
          nextDay,
        ),
      "Saving planned sets...",
    );
    if (!saved) return;
    setPlannerDay(null);
    setPlannerWeek(null);
  };

  const updatePlannerSet = (
    exerciseIndex: number,
    setIndex: number,
    field: "plannedWeight" | "plannedReps" | "targetRpe",
    value: string,
  ) => {
    setPlannerDay((current) => {
      if (!current?.template) return current;
      const next = JSON.parse(JSON.stringify(current));
      const set = next.template.exercises?.[exerciseIndex]?.sets?.[setIndex];
      if (!set) return current;
      set[field] = value || undefined;
      return next;
    });
  };

  const openResume = (block: TrainingBlock) => {
    const occurrence =
      block.pauseState || getTrainingBlockOccurrence(block) || {
        weekNumber: 1,
        dayNumber: 1,
      };
    setResumeTargetId(block.id);
    setResumeWeek(String(occurrence.weekNumber || 1));
    setResumeDay(String(occurrence.dayNumber || 1));
    setResumeDate(getLocalDateKey(block.startDate > Date.now() ? block.startDate : Date.now()));
    setResumeVisible(true);
  };

  const commitResume = async (candidate: TrainingBlock, date: number, conflicts: string[] = []) => {
    const saved = await persist(
      blocks.map((item) => item.id === candidate.id ? candidate
        : (date <= startOfLocalDay(Date.now()) && (item.status === "active" || item.status === "paused")) ||
            (conflicts.includes(item.id) && item.startDate >= date)
          ? { ...item, status: "disabled" as const, updatedAt: Date.now() }
          : item),
      "Saving schedule...",
    );
    if (!saved) return;
    setResumeConflict(null);
    setResumeVisible(false);
    setResumeTargetId(null);
  };

  const confirmResume = async () => {
    const block = blocks.find((item) => item.id === resumeTargetId);
    const date = parseLocalDateInput(resumeDate);
    if (!block || !date || date < startOfLocalDay(Date.now())) {
      showInfo("Check Resume Date", "Choose today or a future date.");
      return;
    }
    const week = Math.max(1, Math.min(block.weekCount, Number(resumeWeek) || 1));
    const day = Math.max(1, Math.min(7, Number(resumeDay) || 1));
    const candidate = block.status === "scheduled"
      ? { ...block, startDate: date, status: date > startOfLocalDay(Date.now()) ? "scheduled" as const : "active" as const, updatedAt: Date.now() }
      : resumeTrainingBlock(block, week, day, date);
    const conflicts = findTrainingBlockConflicts(blocks, {
      ...candidate,
      startDate: date,
    });
    if (conflicts.length) {
      setResumeConflict({ block: candidate, date, ids: conflicts.map((item) => item.id) });
      return;
    }
    await commitResume(candidate, date);
  };

  const openPause = (block: TrainingBlock) => {
    setPauseTargetId(block.id);
    setPauseResumeDate("");
    setPauseVisible(true);
  };

  const confirmPause = async () => {
    const block = blocks.find((item) => item.id === pauseTargetId);
    if (!block) return;
    const date = pauseResumeDate.trim()
      ? parseLocalDateInput(pauseResumeDate)
      : null;
    if (
      pauseResumeDate.trim() &&
      (!date || date <= startOfLocalDay(Date.now()))
    ) {
      showInfo(
        "Check Resume Date",
        "Choose a future date, or clear the date for manual resumption.",
      );
      return;
    }
    const saved = await updateBlock(
      block.id,
      (item) => pauseTrainingBlock(item, date),
      "Pausing block...",
    );
    if (!saved) return;
    setPauseVisible(false);
    setPauseTargetId(null);
    setPauseResumeDate("");
  };

  const regenerateWeek = async (
    deloadMode: TrainingBlockDeloadMode | null,
  ) => {
    if (!selectedBlock || deloadTargetWeek === null) return;
    const saved = await updateBlock(
      selectedBlock.id,
      (block) =>
        regenerateTrainingBlockWeek(block, deloadTargetWeek, deloadMode),
      "Regenerating week...",
    );
    if (!saved) return;
    setDeloadTargetWeek(null);
  };

  const startCurrentWorkout = async (requested = currentOccurrence) => {
    if (!requested || requested.day.type !== "template" || startingWorkoutRef.current) return;
    startingWorkoutRef.current = true;
    try {
    if (uid) {
      const [rawGyms, activeSession, activeStart] = await Promise.all([
        AsyncStorage.getItem(`@user_gyms_${uid}`),
        AsyncStorage.getItem(`@active_session_${uid}`),
        AsyncStorage.getItem(`@active_workout_start_${uid}`),
      ]);
      if (activeSession && activeStart) {
        showInfo(
          "Workout in Progress",
          "Resume or finish your current workout before starting this training-block session.",
        );
        return;
      }
      if (activeSession && !activeStart) {
        await AsyncStorage.removeItem(`@active_session_${uid}`);
      }
      let gyms: any[] = [];
      try {
        gyms = rawGyms ? JSON.parse(rawGyms) : [];
      } catch {
        gyms = [];
      }
      if (!Array.isArray(gyms) || gyms.length === 0) {
        showInfo(
          "Set Up Your Gym",
          "Add at least one gym in Settings before starting this workout.",
        );
        return;
      }
    }
    navigation.navigate("Workout", {
      templateData: {
        ...requested.day.template,
        name: getTrainingBlockWorkoutContext(requested).displayName,
      },
      trainingBlockContext: getTrainingBlockWorkoutContext(requested),
    });
    } catch (error) {
      console.log("Unable to start block workout", error);
      showInfo("Could Not Start", "Please try opening this training day again.");
    } finally { startingWorkoutRef.current = false; }
  };

  const renderHeader = () => (
    <View style={localStyles.header}>
      <TouchableOpacity
        style={localStyles.iconButton}
        onPress={() => navigation.goBack()}
        accessibilityLabel="Back"
      >
        <Ionicons name="chevron-back" size={26} color="#FFF" />
      </TouchableOpacity>
      <View style={{ flex: 1 }}>
        <Text style={localStyles.headerTitle}>Training Blocks</Text>
        <Text style={localStyles.headerSubtitle}>Plan each week without changing your templates</Text>
      </View>
      <TouchableOpacity
        style={[localStyles.iconButton, localStyles.iconButtonAccent]}
        onPress={openCreate}
        accessibilityLabel="Create training block"
      >
        <Ionicons name="add" size={25} color="#000" />
      </TouchableOpacity>
    </View>
  );

  const renderBlockSelector = () => (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={localStyles.selectorRow}
    >
      {blocks.map((block) => {
        const selected = block.id === selectedBlockId;
        return (
          <TouchableOpacity
            key={block.id}
            style={[localStyles.blockChip, selected && localStyles.blockChipActive]}
            onPress={() => {
              setSelectedBlockId(block.id);
              const occurrence = getTrainingBlockOccurrence(block);
              setSelectedWeek(occurrence?.weekNumber || 1);
            }}
          >
            <View
              style={[
                localStyles.statusDot,
                { backgroundColor: getStatusColor(block) },
              ]}
            />
            <Text
              style={[localStyles.blockChipText, selected && localStyles.blockChipTextActive]}
              numberOfLines={1}
            >
              {block.name}
            </Text>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );

  const renderBlockDetail = () => {
    if (!selectedBlock) {
      return (
        <View style={localStyles.emptyState}>
          <View style={localStyles.emptyIcon}>
            <Ionicons name="calendar-outline" size={30} color={GREEN} />
          </View>
          <Text style={localStyles.emptyTitle}>Build your first training block</Text>
          <Text style={localStyles.emptyText}>
            Copy a split into 3–24 independent weeks, program deloads, and plan working sets.
          </Text>
          <TouchableOpacity style={localStyles.primaryButton} onPress={openCreate}>
            <Ionicons name="add" size={19} color="#000" />
            <Text style={localStyles.primaryButtonText}>Create Training Block</Text>
          </TouchableOpacity>
        </View>
      );
    }

    const status = formatStatus(selectedBlock);
    const isPaused = selectedBlock.status === "paused";
    const isDisabled = selectedBlock.status === "disabled";
    const isScheduled = selectedBlock.status === "scheduled" ||
      (selectedBlock.status === "paused" && !!selectedBlock.pauseState?.resumeDate);
    const occurrence = getTrainingBlockOccurrence(selectedBlock);
    const cycleStart = addLocalDays(
      selectedBlock.startDate,
      (occurrence?.cycleNumber ?? selectedBlock.lastPreparedCycle ?? 0) * selectedBlock.weekCount * 7,
    );
    const cycleEnd = addLocalDays(cycleStart, selectedBlock.weekCount * 7 - 1);
    const isCurrentWeek =
      currentOccurrence?.block.id === selectedBlock.id &&
      occurrence?.weekNumber === selectedWeek;

    return (
      <>
        <View style={localStyles.summaryBand}>
          <View style={{ flex: 1 }}>
            <View style={localStyles.statusRow}>
              <View
                style={[
                  localStyles.statusDot,
                  { backgroundColor: getStatusColor(selectedBlock) },
                ]}
              />
              <Text style={[localStyles.statusText, { color: getStatusColor(selectedBlock) }]}>
                {status.toUpperCase()}
              </Text>
            </View>
            <Text style={localStyles.blockTitle}>{selectedBlock.name}</Text>
            <Text style={localStyles.blockMeta}>
              {selectedBlock.weekCount} weeks{selectedBlock.repeat ? " · Repeats" : ""}
            </Text>
            <Text style={localStyles.blockMeta}>
              Start: {formatTrainingBlockDate(cycleStart)}
            </Text>
            <Text style={localStyles.blockMeta}>
              {isPaused ? "End (before pause)" : "End"}: {formatTrainingBlockDate(cycleEnd)}
            </Text>
          </View>
          <TouchableOpacity
            style={localStyles.moreButton}
            onPress={() =>
              setInfo({
                visible: true,
                title: selectedBlock.name,
                message: `This block ${selectedBlock.repeat ? "repeats after its final D7" : "ends after its final D7"}. Planned values clear when a repeated cycle begins.`,
              })
            }
          >
            <Ionicons name="information-circle-outline" size={24} color={MUTED} />
          </TouchableOpacity>
        </View>

        <View style={localStyles.actionRow}>
          {isPaused || isDisabled || isScheduled ? (
            <TouchableOpacity
              style={localStyles.actionButton}
              onPress={() => openResume(selectedBlock)}
            >
              <Ionicons name="play" size={17} color={GREEN} />
              <Text style={localStyles.actionButtonText}>{isScheduled ? "Reschedule" : "Resume"}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={localStyles.actionButton}
              onPress={() => openPause(selectedBlock)}
            >
              <Ionicons name="pause" size={17} color="#FF9F0A" />
              <Text style={localStyles.actionButtonText}>Pause</Text>
            </TouchableOpacity>
          )}
          {!isScheduled && <TouchableOpacity
            style={localStyles.actionButton}
            onPress={() => setRepeatChange({ id: selectedBlock.id, repeat: !selectedBlock.repeat })}
          >
            <Ionicons name="repeat" size={17} color="#0A84FF" />
            <Text style={localStyles.actionButtonText}>
              {selectedBlock.repeat ? "End" : "Repeat"}
            </Text>
          </TouchableOpacity>}
          {!isDisabled && (
            <TouchableOpacity
              style={localStyles.actionButton}
              onPress={() =>
                updateBlock(selectedBlock.id, (block) => ({
                  ...block,
                  status: "disabled",
                  pauseState: null,
                  updatedAt: Date.now(),
                }))
              }
            >
              <Ionicons name="power-outline" size={17} color={MUTED} />
              <Text style={localStyles.actionButtonText}>{isScheduled ? "Cancel Schedule" : "Disable"}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={localStyles.actionButton}
            onPress={() => setDeleteTargetId(selectedBlock.id)}
          >
            <Ionicons name="trash-outline" size={17} color="#FF453A" />
            <Text style={[localStyles.actionButtonText, { color: "#FF453A" }]}>Delete</Text>
          </TouchableOpacity>
        </View>

        <View style={localStyles.sectionHeader}>
          <Text style={localStyles.sectionTitle}>Weeks</Text>
          <Text style={localStyles.sectionHint}>Tap the selected week to change deload status</Text>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={localStyles.weekRow}
        >
          {selectedBlock.weeks.map((week) => {
            const selected = week.weekNumber === selectedWeek;
            const trainingDays = week.days.filter((day) => day.type === "template");
            const grey = trainingDays.length > 0 && trainingDays.every((day) =>
              blockDayIsGrey(selectedBlock, occurrence?.cycleNumber ?? selectedBlock.lastPreparedCycle ?? 0, week.weekNumber, day.dayNumber, history));
            return (
              <TouchableOpacity
                key={week.id}
                style={[
                  localStyles.weekChip,
                  week.isDeload && localStyles.weekChipDeload,
                  selected && localStyles.weekChipActive,
                ]}
                onPress={() => {
                  if (selected) setDeloadTargetWeek(week.weekNumber);
                  else setSelectedWeek(week.weekNumber);
                }}
              >
                <Text style={[localStyles.weekChipText, grey && { color: MUTED }, selected && { color: "#000" }]}>W{week.weekNumber}</Text>
                {week.isDeload && (
                  <Text style={[localStyles.weekChipSub, selected && { color: "#000" }]}>DELOAD</Text>
                )}
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <View style={localStyles.weekHeadingRow}>
          <View>
            <Text style={localStyles.weekHeading}>Week {selectedWeek}</Text>
            <Text style={localStyles.weekSubheading}>
              {selectedWeekData?.isDeload
                ? selectedWeekData.deloadMode === "keepSets"
                  ? "Deload week · same set structure"
                  : "Deload week · one fewer working set"
                : "Standard training week"}
            </Text>
          </View>
          {isCurrentWeek && occurrence?.day.type === "template" && (
            <TouchableOpacity style={localStyles.startNowButton} onPress={() => startCurrentWorkout()}>
              <Ionicons name="play" size={15} color="#000" />
              <Text style={localStyles.startNowText}>Today</Text>
            </TouchableOpacity>
          )}
        </View>

        {(selectedWeekData?.days || []).map((day) => {
          const plannedWeights = countPlannedWeights(day);
          const cycle = occurrence?.cycleNumber ?? selectedBlock.lastPreparedCycle ?? 0;
          const dayDate = addLocalDays(selectedBlock.startDate, cycle * selectedBlock.weekCount * 7 + (selectedWeek - 1) * 7 + day.dayNumber - 1);
          const isPast = blockDayIsGrey(selectedBlock, cycle, selectedWeek, day.dayNumber, history);
          const override = selectedBlock.scheduleOverrides?.[getLocalDateKey(dayDate)];
          const moved = Object.values(selectedBlock.scheduleOverrides || {}).some((entry) => entry.sourceDate === getLocalDateKey(dayDate));
          const isToday =
            occurrence?.weekNumber === selectedWeek &&
            occurrence?.dayNumber === day.dayNumber;
          const workingSets = (day.template?.exercises || []).reduce(
            (count: number, exercise: any) =>
              count + (exercise.sets || []).filter((set: any) => !set.isWarmup).length,
            0,
          );
          return (
            <View key={day.dayNumber} style={[localStyles.dayRow, isToday && localStyles.dayRowToday]}>
              <View style={[localStyles.dayNumber, day.type === "rest" && localStyles.dayNumberRest]}>
                <Text style={[localStyles.dayNumberText, isPast && { color: MUTED }]}>D{day.dayNumber}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[localStyles.dayTitle, isPast && { color: MUTED }]} numberOfLines={1}>
                  {day.label || (day.type === "rest" ? "Rest" : "Training")}
                </Text>
                <Text style={localStyles.dayMeta} numberOfLines={1}>
                  {day.type === "rest"
                    ? "Rest day"
                    : `${day.template?.exercises?.length || 0} exercises · ${workingSets} working sets`}
                </Text>
                {(moved || override?.label === "Skipped") && <Text style={localStyles.dayMeta}>{moved ? "Moved" : "Skipped"}</Text>}
              </View>
              {day.type === "template" && (
                <View style={localStyles.dayActions}>
                  {(moved || override?.label === "Skipped") ? (
                    <TouchableOpacity style={localStyles.smallIconButton} accessibilityLabel={moved ? "Undo Move" : "Undo Skip"}
                      onPress={async () => {
                        try {
                        const raw = await AsyncStorage.getItem(`@active_session_${uid}`);
                        const active = raw ? JSON.parse(raw)?.trainingBlockContext : null;
                        const latest = JSON.parse(await AsyncStorage.getItem(`@workout_history_${uid}`) || "[]");
                        if (hasCompletedBlockDay(latest, selectedBlock.id, cycle, selectedWeek, day.dayNumber) ||
                          (active?.blockId === selectedBlock.id && active.cycleNumber === cycle && active.weekNumber === selectedWeek && active.dayNumber === day.dayNumber)) {
                          showInfo("Workout Already Started", "Finish or discard the running workout first. Completed workouts cannot be moved back.");
                          return;
                        }
                        await updateBlock(selectedBlock.id, (block) => undoBlockScheduleChange(block, dayDate));
                        } catch (error) {
                          console.log("Unable to undo schedule change", error);
                          showInfo("Could Not Undo", "Your schedule was not changed. Please try again.");
                        }
                      }}>
                      <Ionicons name="arrow-undo-outline" size={19} color={GREEN} />
                    </TouchableOpacity>
                  ) : !isDisabled && !isScheduled && (
                    <TouchableOpacity style={localStyles.smallIconButton} accessibilityLabel={`Start W${selectedWeek}D${day.dayNumber}`}
                      onPress={() => startCurrentWorkout(getTrainingBlockOccurrence({ ...selectedBlock, status: "active" }, dayDate))}>
                      <Ionicons name="play" size={19} color={GREEN} />
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={[
                      localStyles.smallIconButton,
                      plannedWeights > 0 && { backgroundColor: GREEN, borderColor: GREEN },
                    ]}
                    onPress={() => openPlanner(day)}
                    accessibilityLabel={`Plan D${day.dayNumber}${plannedWeights > 0 ? ", planned weights saved" : ""}`}
                  >
                    <Ionicons name="options-outline" size={19} color={plannedWeights > 0 ? "#000" : GREEN} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={localStyles.smallIconButton}
                    onPress={() =>
                      navigation.navigate("EditTemplate", {
                        templateData: day.template,
                        trainingBlockContext: {
                          blockId: selectedBlock.id,
                          weekNumber: selectedWeek,
                          dayNumber: day.dayNumber,
                        },
                      })
                    }
                    accessibilityLabel={`Edit D${day.dayNumber}`}
                  >
                    <Ionicons name="create-outline" size={19} color="#FFF" />
                  </TouchableOpacity>
                </View>
              )}
            </View>
          );
        })}
      </>
    );
  };

  return (
    <SafeAreaView style={localStyles.screen} edges={["top"]}>
      {renderHeader()}
      {loading ? (
        <View style={localStyles.loadingWrap}>
          <ActivityIndicator size="large" color={GREEN} />
        </View>
      ) : (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) + 24 }}
          showsVerticalScrollIndicator={false}
        >
          {blocks.length > 0 && renderBlockSelector()}
          <View style={localStyles.content}>{renderBlockDetail()}</View>
        </ScrollView>
      )}

      <Modal visible={createVisible} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={localStyles.modalScreen} edges={["top", "bottom"]}>
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
          >
            <View style={localStyles.modalHeader}>
              <TouchableOpacity onPress={() => setCreateVisible(false)}>
                <Text style={localStyles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <Text style={localStyles.modalTitle}>New Training Block</Text>
              <TouchableOpacity onPress={createBlock}>
                <Text style={localStyles.saveText}>Create</Text>
              </TouchableOpacity>
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={localStyles.modalContent}
            >
              <Text style={localStyles.fieldLabel}>BLOCK NAME</Text>
              <TextInput
                style={localStyles.textInput}
                value={draftName}
                onChangeText={setDraftName}
                placeholder="Training Block"
                placeholderTextColor={MUTED}
                maxLength={LIMITS.nameChars}
              />

              <View style={localStyles.twoColumnRow}>
                <View style={{ flex: 1 }}>
                  <Text style={localStyles.fieldLabel}>START DATE</Text>
                  <NativeDateTimeField
                    label="Block start date"
                    active={createVisible}
                    value={new Date(parseLocalDateInput(draftStartDate) || Date.now())}
                    onChange={date => { if (date) setDraftStartDate(getLocalDateKey(date)); }}
                    minimumDate={earliestBlockStartDate(draftWeekCount)}
                  />
                </View>
                <View style={{ width: 136 }}>
                  <Text style={localStyles.fieldLabel}>WEEKS</Text>
                  <View style={localStyles.stepper}>
                    <TouchableOpacity
                      style={localStyles.stepperButton}
                      onPress={() => {
                        const next = Math.max(3, draftWeekCount - 1);
                        setDraftWeekCount(next);
                        const earliest = earliestBlockStartDate(next);
                        if ((parseLocalDateInput(draftStartDate) || 0) < earliest.getTime()) {
                          setDraftStartDate(getLocalDateKey(earliest));
                        }
                        setDraftDeloadWeeks((weeks) => weeks.filter((week) => week <= next));
                      }}
                    >
                      <Ionicons name="remove" size={19} color="#FFF" />
                    </TouchableOpacity>
                    <Text style={localStyles.stepperValue}>{draftWeekCount}</Text>
                    <TouchableOpacity
                      style={localStyles.stepperButton}
                      onPress={() => setDraftWeekCount((value) => Math.min(24, value + 1))}
                    >
                      <Ionicons name="add" size={19} color="#FFF" />
                    </TouchableOpacity>
                  </View>
                </View>
              </View>

              <Text style={localStyles.fieldLabel}>COPY A SPLIT</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {folders.map((folder) => (
                  <TouchableOpacity
                    key={folder.id}
                    style={[
                      localStyles.sourceChip,
                      draftSourceFolderId === folder.id && localStyles.sourceChipActive,
                    ]}
                    onPress={() => selectSourceFolder(folder)}
                  >
                    <Ionicons
                      name="folder-outline"
                      size={15}
                      color={draftSourceFolderId === folder.id ? "#000" : GREEN}
                    />
                    <Text
                      style={[
                        localStyles.sourceChipText,
                        draftSourceFolderId === folder.id && { color: "#000" },
                      ]}
                    >
                      {folder.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              {folders.length === 0 && (
                <Text style={localStyles.helpText}>No split folders yet. Assign D1–D7 manually below.</Text>
              )}

              <Text style={localStyles.fieldLabel}>D1–D7 SCHEDULE</Text>
              <View style={localStyles.scheduleList}>
                {draftDays.map((day) => (
                  <TouchableOpacity
                    key={day.dayNumber}
                    style={localStyles.scheduleRow}
                    onPress={() => setTemplatePickerDay(day.dayNumber)}
                  >
                    <Text style={localStyles.scheduleDay}>D{day.dayNumber}</Text>
                    <Text
                      style={[
                        localStyles.scheduleName,
                        day.type === "rest" && { color: MUTED },
                      ]}
                      numberOfLines={1}
                    >
                      {day.label || "Rest"}
                    </Text>
                    <Ionicons name="chevron-forward" size={20} color={MUTED} />
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={localStyles.fieldLabel}>DELOAD WEEKS</Text>
              <View style={localStyles.wrapRow}>
                {Array.from({ length: draftWeekCount }, (_, index) => index + 1).map((week) => {
                  const selected = draftDeloadWeeks.includes(week);
                  return (
                    <TouchableOpacity
                      key={week}
                      style={[localStyles.deloadChip, selected && localStyles.deloadChipActive]}
                      onPress={() =>
                        setDraftDeloadWeeks((current) =>
                          selected
                            ? current.filter((value) => value !== week)
                            : [...current, week].sort((a, b) => a - b),
                        )
                      }
                    >
                      <Text style={[localStyles.deloadChipText, selected && { color: "#000" }]}>W{week}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {draftDeloadWeeks.length > 0 && (
                <>
                  <Text style={localStyles.fieldLabel}>DELOAD METHOD</Text>
                  <View style={localStyles.deloadMethodRow}>
                    <TouchableOpacity
                      style={[
                        localStyles.deloadMethodButton,
                        draftDeloadMode === "reduceSets" &&
                          localStyles.deloadMethodButtonActive,
                      ]}
                      onPress={() => setDraftDeloadMode("reduceSets")}
                    >
                      <Text
                        style={[
                          localStyles.deloadMethodText,
                          draftDeloadMode === "reduceSets" &&
                            localStyles.deloadMethodTextActive,
                        ]}
                      >
                        Reduce One Set
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        localStyles.deloadMethodButton,
                        draftDeloadMode === "keepSets" &&
                          localStyles.deloadMethodButtonActive,
                      ]}
                      onPress={() => setDraftDeloadMode("keepSets")}
                    >
                      <Text
                        style={[
                          localStyles.deloadMethodText,
                          draftDeloadMode === "keepSets" &&
                            localStyles.deloadMethodTextActive,
                        ]}
                      >
                        Keep Same Sets
                      </Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}
              <Text style={localStyles.helpText}>
                You can still edit every deload day and plan its weight, reps, and target RPE independently.
              </Text>
            </ScrollView>
          </KeyboardAvoidingView>
          <CustomAlert
            inline
            visible={!!pendingConflictBlock}
            title="Schedule Conflict"
            message={`This block overlaps ${blocks
              .filter((block) => conflictIds.includes(block.id))
              .map((block) => block.name)
              .join(", ")}. ${pendingConflictBlock && pendingConflictBlock.startDate <= startOfLocalDay(Date.now())
                ? "Continuing will disable your current block and activate this one. Saved plans are kept."
                : "The new block will take priority on its start date. Your current block stays active until then."}`}
            buttons={[
              { text: "Cancel", style: "cancel" },
              { text: "Continue", onPress: () => pendingConflictBlock && commitNewBlock(pendingConflictBlock, conflictIds) },
            ]}
            onClose={() => setPendingConflictBlock(null)}
          />
          <CustomAlert
            inline
            visible={info.visible}
            title={info.title}
            message={info.message}
            buttons={[{ text: "OK" }]}
            onClose={() => setInfo({ ...info, visible: false })}
          />
        {templatePickerDay !== null && <View style={[StyleSheet.absoluteFillObject, localStyles.centeredBackdrop, { zIndex: 1001 }]}>
          <View style={localStyles.pickerModal}>
            <View style={localStyles.pickerHeader}>
              <View>
                <Text style={localStyles.pickerTitle}>Choose D{templatePickerDay}</Text>
                <Text style={localStyles.pickerSubtitle}>All templates</Text>
              </View>
              <TouchableOpacity style={localStyles.closeButton} onPress={() => setTemplatePickerDay(null)}>
                <Ionicons name="close" size={22} color="#FFF" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 420 }} keyboardShouldPersistTaps="handled">
              <TouchableOpacity style={localStyles.pickerRow} onPress={() => setDraftDayTemplate(null)}>
                <View style={localStyles.pickerIcon}>
                  <Ionicons name="moon-outline" size={19} color={MUTED} />
                </View>
                <Text style={localStyles.pickerRowText}>Rest</Text>
              </TouchableOpacity>
              {templates.map((template) => (
                <TouchableOpacity
                  key={template.id}
                  style={localStyles.pickerRow}
                  onPress={() => setDraftDayTemplate(template)}
                >
                  <View style={[localStyles.pickerIcon, { backgroundColor: "rgba(50,215,75,0.12)" }]}>
                    <Ionicons name="barbell-outline" size={19} color={GREEN} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={localStyles.pickerRowText}>{template.name}</Text>
                    <Text style={localStyles.pickerRowMeta}>{template.exercises?.length || 0} exercises</Text>
                  </View>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>}
        </SafeAreaView>
      </Modal>

      <Modal visible={!!plannerDay} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={localStyles.modalScreen} edges={["top", "bottom"]}>
          <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <View style={localStyles.modalHeader}>
              <TouchableOpacity onPress={() => setPlannerDay(null)}>
                <Text style={localStyles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <Text style={localStyles.modalTitle}>Plan W{plannerWeek}D{plannerDay?.dayNumber}</Text>
              <TouchableOpacity onPress={savePlanner}>
                <Text style={localStyles.saveText}>Save</Text>
              </TouchableOpacity>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={localStyles.modalContent}>
              <Text style={localStyles.fieldLabel}>SESSION LABEL</Text>
              <TextInput
                style={localStyles.textInput}
                value={plannerDay?.label || ""}
                onChangeText={(label) => setPlannerDay((day) => (day ? { ...day, label } : day))}
                placeholder="Upper"
                placeholderTextColor={MUTED}
                maxLength={LIMITS.nameChars}
              />
              <Text style={localStyles.helpText}>
                Planned values apply only to working sets. Empty fields keep IronVault’s normal historical prefill and placeholders.
              </Text>
              {(plannerDay?.template?.exercises || []).map((exercise: any, exerciseIndex: number) => {
                let workingNumber = 0;
                return (
                  <View key={exercise.id || exerciseIndex} style={localStyles.planExercise}>
                    <Text style={localStyles.planExerciseName}>{formatExerciseDisplayName(exercise)}</Text>
                    <View style={localStyles.planHeaderRow}>
                      <Text style={planningStyles.planSetHeader}>SET</Text>
                      <Text style={localStyles.planHeader}>
                        WEIGHT ({selectedBlock?.unit || metric})
                      </Text>
                      <Text style={localStyles.planHeader}>REPS</Text>
                      <Text style={localStyles.planHeader}>TARGET RPE</Text>
                    </View>
                    {(exercise.sets || []).map((set: any, setIndex: number) => {
                      if (set.isWarmup) return null;
                      workingNumber += 1;
                      return (
                        <View key={`${exerciseIndex}-${setIndex}`} style={localStyles.planSetRow}>
                          <Text style={localStyles.planSetNumber}>{workingNumber}</Text>
                          <TextInput
                            style={localStyles.planInput}
                            value={set.plannedWeight || ""}
                            onChangeText={(value) =>
                              updatePlannerSet(
                                exerciseIndex,
                                setIndex,
                                "plannedWeight",
                                sanitizeSetWeightInput(value, set.plannedWeight || ""),
                              )
                            }
                            placeholder="History"
                            placeholderTextColor="#555"
                            keyboardType={Platform.OS === "ios" ? "decimal-pad" : "numeric"}
                            maxLength={7}
                          />
                          <TextInput
                            style={localStyles.planInput}
                            value={set.plannedReps || ""}
                            onChangeText={(value) =>
                              updatePlannerSet(exerciseIndex, setIndex, "plannedReps", sanitizeRepsInput(value))
                            }
                            placeholder="History"
                            placeholderTextColor="#555"
                            keyboardType="number-pad"
                            maxLength={2}
                          />
                          <TextInput
                            style={localStyles.planInput}
                            value={set.targetRpe || ""}
                            onChangeText={(value) =>
                              updatePlannerSet(
                                exerciseIndex,
                                setIndex,
                                "targetRpe",
                                sanitizeRpeInput(value, set.targetRpe || ""),
                              )
                            }
                            onBlur={() =>
                              updatePlannerSet(
                                exerciseIndex,
                                setIndex,
                                "targetRpe",
                                formatRpeValue(set.targetRpe),
                              )
                            }
                            placeholder="—"
                            placeholderTextColor="#555"
                            keyboardType={Platform.OS === "ios" ? "decimal-pad" : "numeric"}
                            maxLength={4}
                          />
                        </View>
                      );
                    })}
                  </View>
                );
              })}
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      <Modal visible={resumeVisible} transparent animationType="fade">
        <View style={localStyles.centeredBackdrop}>
          <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={localStyles.resumeModal}>
            <Text style={localStyles.pickerTitle}>{blocks.find((block) => block.id === resumeTargetId)?.status === "scheduled" ? "Reschedule Training Block" : "Resume Training Block"}</Text>
            <Text style={localStyles.pickerSubtitle}>{blocks.find((block) => block.id === resumeTargetId)?.status === "scheduled" ? "Choose a new start date. Your planned weeks stay unchanged." : "Choose the week, day, and date to continue from."}</Text>
            {blocks.find((block) => block.id === resumeTargetId)?.status !== "scheduled" && <View style={localStyles.threeColumnRow}>
              <View style={{ flex: 1 }}>
                <Text style={localStyles.fieldLabel}>WEEK</Text>
                <TextInput style={localStyles.textInput} value={resumeWeek} onChangeText={setResumeWeek} keyboardType="number-pad" maxLength={2} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={localStyles.fieldLabel}>DAY</Text>
                <TextInput style={localStyles.textInput} value={resumeDay} onChangeText={setResumeDay} keyboardType="number-pad" maxLength={1} />
              </View>
            </View>
            }
            <Text style={localStyles.fieldLabel}>DATE</Text>
            <NativeDateTimeField label="Block resume date" active={resumeVisible}
              value={new Date(parseLocalDateInput(resumeDate) || Date.now())}
              onChange={date => { if (date) setResumeDate(getLocalDateKey(date)); }} minimumDate={localDayDate()} />
            <View style={localStyles.modalButtonRow}>
              <TouchableOpacity style={localStyles.secondaryModalButton} onPress={() => setResumeVisible(false)}>
                <Text style={localStyles.secondaryModalButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={localStyles.primaryModalButton} onPress={confirmResume}>
                <Text style={localStyles.primaryModalButtonText}>Confirm</Text>
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
          <CustomAlert
            inline
            visible={!!resumeConflict}
            title="Schedule Conflict"
            message={`This schedule overlaps ${blocks.filter((block) => resumeConflict?.ids.includes(block.id)).map((block) => block.name).join(", ")}. Continue to replace the conflicting schedule${resumeConflict && resumeConflict.date > startOfLocalDay(Date.now()) ? " on the selected date? Your current block stays active until then." : " now? Saved plans will be kept."}`}
            buttons={[
              { text: "Cancel", style: "cancel" },
              { text: "Continue", onPress: () => resumeConflict && commitResume(resumeConflict.block, resumeConflict.date, resumeConflict.ids) },
            ]}
            onClose={() => setResumeConflict(null)}
          />
          <CustomAlert inline visible={info.visible} title={info.title} message={info.message}
            buttons={[{ text: "OK" }]} onClose={() => setInfo({ ...info, visible: false })} />
        </View>
      </Modal>

      <Modal visible={pauseVisible} transparent animationType="fade">
        <View style={localStyles.centeredBackdrop}>
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={localStyles.resumeModal}
          >
            <Text style={localStyles.pickerTitle}>Pause Training Block</Text>
            <Text style={localStyles.pickerSubtitle}>
              The block stays on its current day. Add an optional future date for automatic resumption.
            </Text>
            <Text style={localStyles.fieldLabel}>RESUME DATE</Text>
            <NativeDateTimeField label="Automatic block resumption" active={pauseVisible} optional
              value={pauseResumeDate ? new Date(parseLocalDateInput(pauseResumeDate) || Date.now()) : null}
              onChange={date => setPauseResumeDate(date ? getLocalDateKey(date) : "")}
              emptyLabel="Set resumption date" minimumDate={localDayDate(Date.now(), 1)} />
            <View style={localStyles.modalButtonRow}>
              <TouchableOpacity
                style={localStyles.secondaryModalButton}
                onPress={() => setPauseVisible(false)}
              >
                <Text style={localStyles.secondaryModalButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={localStyles.primaryModalButton}
                onPress={confirmPause}
              >
                <Text style={localStyles.primaryModalButtonText}>Pause</Text>
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      <CustomAlert
        visible={repeatChange !== null}
        title={repeatChange?.repeat ? "Repeat This Block?" : "Stop Repeating?"}
        message={repeatChange?.repeat
          ? "After the final week's D7, this block will restart at W1D1. Planned inputs will clear for the new cycle."
          : "This block will stay active until the final week's D7, then end without restarting. It will not end now."}
        buttons={[
          { text: "Cancel", style: "cancel" },
          {
            text: repeatChange?.repeat ? "Repeat" : "End Repeat",
            onPress: () => {
              if (!repeatChange) return;
              return updateBlock(repeatChange.id, (block) => ({
                ...block,
                repeat: repeatChange.repeat,
                updatedAt: Date.now(),
              }));
            },
          },
        ]}
        onClose={() => setRepeatChange(null)}
      />

      <CustomAlert
        visible={deleteTargetId !== null}
        title="Delete Training Block?"
        message="The generated weeks and planned values will be permanently deleted. Completed workout history stays safe."
        buttons={[
          { text: "Cancel", style: "cancel", onPress: () => setDeleteTargetId(null) },
          {
            text: "Delete",
            style: "destructive",
            onPress: async () => {
              if (!deleteTargetId) return;
              setBlockingMessage("Deleting block...");
              try {
                const next = await deleteTrainingBlock(deleteTargetId);
                setBlocks(next);
                setSelectedBlockId(next[0]?.id || null);
                setSelectedWeek(1);
              } catch (error) {
                console.log("Unable to delete training block", error);
                showInfo(
                  "Could Not Delete",
                  "The training block could not be deleted. Please try again.",
                );
              } finally {
                setBlockingMessage("");
                setDeleteTargetId(null);
              }
            },
          },
        ]}
        onClose={() => setDeleteTargetId(null)}
      />

      <CustomAlert
        visible={deloadTargetWeek !== null}
        title={`Configure W${deloadTargetWeek || ""}`}
        message="Choose how this week should be rebuilt from the block’s original schedule. Any custom exercises, order, sets, and planned values currently saved in this week will be overwritten."
        buttons={[
          { text: "Cancel", style: "cancel", onPress: () => setDeloadTargetWeek(null) },
          { text: "Standard Week", style: "default", onPress: () => regenerateWeek(null) },
          { text: "Deload · Reduce One Set", style: "default", onPress: () => regenerateWeek("reduceSets") },
          { text: "Deload · Keep Same Sets", style: "default", onPress: () => regenerateWeek("keepSets") },
        ]}
        onClose={() => setDeloadTargetWeek(null)}
      />

      <CustomAlert
        visible={info.visible && !createVisible && !resumeVisible}
        title={info.title}
        message={info.message}
        buttons={[{ text: "OK", style: "default", onPress: () => setInfo({ ...info, visible: false }) }]}
        onClose={() => setInfo({ ...info, visible: false })}
      />
      <BlockingOverlay visible={!!blockingMessage} message={blockingMessage} />
    </SafeAreaView>
  );
}

const localStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#000" },
  header: {
    minHeight: 76,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
  },
  iconButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    backgroundColor: SURFACE,
  },
  iconButtonAccent: { backgroundColor: GREEN },
  headerTitle: { color: "#FFF", fontSize: 21, fontWeight: "900" },
  headerSubtitle: { color: MUTED, fontSize: 11, fontWeight: "700", marginTop: 3 },
  loadingWrap: { flex: 1, alignItems: "center", justifyContent: "center" },
  selectorRow: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4, gap: 8 },
  blockChip: {
    maxWidth: 190,
    height: 42,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 14,
    backgroundColor: SURFACE,
    borderWidth: 1,
    borderColor: BORDER,
  },
  blockChipActive: { backgroundColor: "rgba(50,215,75,0.12)", borderColor: GREEN },
  blockChipText: { color: "#C7C7CC", fontSize: 13, fontWeight: "800", maxWidth: 145 },
  blockChipTextActive: { color: "#FFF" },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  content: { paddingHorizontal: 16, paddingTop: 16 },
  emptyState: { alignItems: "center", paddingVertical: 72, paddingHorizontal: 28 },
  emptyIcon: {
    width: 62,
    height: 62,
    borderRadius: 20,
    backgroundColor: "rgba(50,215,75,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  emptyTitle: { color: "#FFF", fontSize: 21, fontWeight: "900", marginTop: 18, textAlign: "center" },
  emptyText: { color: MUTED, fontSize: 14, lineHeight: 21, textAlign: "center", marginTop: 8 },
  primaryButton: {
    minHeight: 50,
    marginTop: 22,
    paddingHorizontal: 20,
    borderRadius: 16,
    backgroundColor: GREEN,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  primaryButtonText: { color: "#000", fontSize: 15, fontWeight: "900" },
  summaryBand: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
  },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  statusText: { fontSize: 11, fontWeight: "900" },
  blockTitle: { color: "#FFF", fontSize: 28, fontWeight: "900", marginTop: 8 },
  blockMeta: { color: MUTED, fontSize: 13, fontWeight: "700", marginTop: 6, lineHeight: 18 },
  moreButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 14 },
  actionButton: {
    minHeight: 42,
    paddingHorizontal: 13,
    borderRadius: 14,
    backgroundColor: SURFACE,
    borderWidth: 1,
    borderColor: BORDER,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
  },
  actionButtonText: { color: "#FFF", fontSize: 12, fontWeight: "900" },
  sectionHeader: { marginTop: 28, marginBottom: 10 },
  sectionTitle: { color: "#FFF", fontSize: 18, fontWeight: "900" },
  sectionHint: { color: MUTED, fontSize: 11, fontWeight: "600", marginTop: 4 },
  weekRow: { gap: 8, paddingBottom: 4 },
  weekChip: {
    minWidth: 58,
    height: 48,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: SURFACE,
    borderWidth: 1,
    borderColor: BORDER,
    alignItems: "center",
    justifyContent: "center",
  },
  weekChipDeload: { borderColor: "rgba(255,159,10,0.65)" },
  weekChipActive: { backgroundColor: GREEN, borderColor: GREEN },
  weekChipText: { color: "#FFF", fontSize: 14, fontWeight: "900" },
  weekChipSub: { color: "#FF9F0A", fontSize: 7, fontWeight: "900", marginTop: 1 },
  weekHeadingRow: { marginTop: 22, marginBottom: 10, flexDirection: "row", alignItems: "center" },
  weekHeading: { color: "#FFF", fontSize: 20, fontWeight: "900" },
  weekSubheading: { color: MUTED, fontSize: 12, fontWeight: "600", marginTop: 3 },
  startNowButton: {
    marginLeft: "auto",
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 13,
    backgroundColor: GREEN,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  startNowText: { color: "#000", fontSize: 12, fontWeight: "900" },
  dayRow: {
    minHeight: 74,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
  },
  dayRowToday: { backgroundColor: "rgba(50,215,75,0.05)" },
  dayNumber: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: "rgba(50,215,75,0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  dayNumberRest: { backgroundColor: SURFACE },
  dayNumberText: { color: "#FFF", fontSize: 13, fontWeight: "900" },
  dayTitle: { color: "#FFF", fontSize: 15, fontWeight: "900" },
  dayMeta: { color: MUTED, fontSize: 11, fontWeight: "600", marginTop: 4 },
  dayActions: { flexDirection: "row", gap: 6 },
  smallIconButton: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: SURFACE,
    alignItems: "center",
    justifyContent: "center",
  },
  modalScreen: { flex: 1, backgroundColor: "#000" },
  modalHeader: {
    minHeight: 60,
    paddingHorizontal: 18,
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  modalTitle: { color: "#FFF", fontSize: 17, fontWeight: "900" },
  cancelText: { color: MUTED, fontSize: 15, fontWeight: "800" },
  saveText: { color: GREEN, fontSize: 15, fontWeight: "900" },
  modalContent: { padding: 18, paddingBottom: 50 },
  fieldLabel: { color: MUTED, fontSize: 10, fontWeight: "900", marginTop: 17, marginBottom: 8 },
  textInput: {
    height: 50,
    borderRadius: 14,
    backgroundColor: SURFACE,
    borderWidth: 1,
    borderColor: BORDER,
    color: "#FFF",
    paddingHorizontal: 14,
    fontSize: 15,
    fontWeight: "800",
  },
  twoColumnRow: { gap: 12 },
  threeColumnRow: { flexDirection: "row", gap: 10 },
  stepper: {
    height: 50,
    borderRadius: 14,
    backgroundColor: SURFACE,
    borderWidth: 1,
    borderColor: BORDER,
    flexDirection: "row",
    alignItems: "center",
  },
  stepperButton: { width: 42, height: 48, alignItems: "center", justifyContent: "center" },
  stepperValue: { flex: 1, color: "#FFF", fontSize: 17, fontWeight: "900", textAlign: "center" },
  sourceChip: {
    height: 40,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BORDER,
    backgroundColor: SURFACE,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  sourceChipActive: { backgroundColor: GREEN, borderColor: GREEN },
  sourceChipText: { color: "#FFF", fontSize: 12, fontWeight: "900" },
  helpText: { color: MUTED, fontSize: 12, lineHeight: 18, fontWeight: "600", marginTop: 10 },
  scheduleList: { borderTopWidth: 1, borderTopColor: BORDER },
  scheduleRow: { minHeight: 54, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderBottomColor: BORDER },
  scheduleDay: { width: 42, color: GREEN, fontSize: 13, fontWeight: "900" },
  scheduleName: { flex: 1, color: "#FFF", fontSize: 14, fontWeight: "800" },
  wrapRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  deloadChip: {
    width: 50,
    height: 40,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: BORDER,
    backgroundColor: SURFACE,
    alignItems: "center",
    justifyContent: "center",
  },
  deloadChipActive: { backgroundColor: "#FF9F0A", borderColor: "#FF9F0A" },
  deloadChipText: { color: "#FFF", fontSize: 12, fontWeight: "900" },
  deloadMethodRow: { flexDirection: "row", gap: 10 },
  deloadMethodButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BORDER,
    backgroundColor: SURFACE,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  deloadMethodButtonActive: { backgroundColor: "#FF9F0A", borderColor: "#FF9F0A" },
  deloadMethodText: { color: "#FFF", fontSize: 12, fontWeight: "900", textAlign: "center" },
  deloadMethodTextActive: { color: "#000" },
  centeredBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.78)", alignItems: "center", justifyContent: "center", padding: 20 },
  pickerModal: { width: "100%", maxWidth: 440, maxHeight: 560, borderRadius: 22, backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, overflow: "hidden" },
  pickerHeader: { minHeight: 74, padding: 16, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderBottomColor: BORDER },
  pickerTitle: { color: "#FFF", fontSize: 20, fontWeight: "900" },
  pickerSubtitle: { color: MUTED, fontSize: 12, fontWeight: "600", marginTop: 4 },
  closeButton: { marginLeft: "auto", width: 40, height: 40, borderRadius: 20, backgroundColor: SURFACE, alignItems: "center", justifyContent: "center" },
  pickerRow: { minHeight: 64, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 12, borderBottomWidth: 1, borderBottomColor: BORDER },
  pickerIcon: { width: 40, height: 40, borderRadius: 13, backgroundColor: SURFACE, alignItems: "center", justifyContent: "center" },
  pickerRowText: { color: "#FFF", fontSize: 15, fontWeight: "900" },
  pickerRowMeta: { color: MUTED, fontSize: 11, fontWeight: "600", marginTop: 3 },
  planExercise: planningStyles.planExercise,
  planExerciseName: planningStyles.planExerciseName,
  planHeaderRow: planningStyles.planHeaderRow,
  planHeader: planningStyles.planColumnHeader,
  planSetRow: planningStyles.planSetRow,
  planSetNumber: planningStyles.planSetNumber,
  planInput: planningStyles.planInput,
  resumeModal: { width: "100%", maxWidth: 420, borderRadius: 22, backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, padding: 20 },
  modalButtonRow: { flexDirection: "row", gap: 10, marginTop: 22 },
  secondaryModalButton: { flex: 1, height: 50, borderRadius: 15, backgroundColor: SURFACE, alignItems: "center", justifyContent: "center" },
  secondaryModalButtonText: { color: "#FFF", fontSize: 14, fontWeight: "900" },
  primaryModalButton: { flex: 1, height: 50, borderRadius: 15, backgroundColor: GREEN, alignItems: "center", justifyContent: "center" },
  primaryModalButtonText: { color: "#000", fontSize: 14, fontWeight: "900" },
});

import { useFocusEffect, useRouter } from "expo-router";
import {
  ArrowLeft,
  Bell,
  Bookmark,
  Minus,
  Play,
  Plus,
  Trash2,
  Volume2,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useColorScheme } from "@/components/useColorScheme";
import { getThemePalette } from "@/constants/theme";
import {
  deleteCustomTimerPreset,
  getDatabase,
  getTimerPresets,
  saveCustomTimerPreset,
  type AppDatabase,
  type TimerPresetRecord,
} from "@/db";
import type { TimerTargetType } from "@/db/validation";
import {
  FREE_TIMER_LIMITS,
  buildFreeTimerSession,
  calculateFreeTimer,
  formatDurationMMSS,
  formatDurationSummary,
  formatPresetBreathRatio,
  setPendingPlayerSession,
  stepFreeTimerValue,
  type FreeTimerAudioMode,
  type FreeTimerField,
  type SessionDefinition,
} from "@/engine";

export interface FreeTimerScreenProps {
  /** Optionale Drizzle-DB-Instanz (Standard: lokale Expo-SQLite-Instanz). */
  db?: AppDatabase;
  /** Optionaler Zurück-Callback (Standard: router.back()). */
  onBack?: () => void;
  /** Optionaler Start-Callback (Standard: Navigation zu /player im Modus free_timer). */
  onStartSession?: (
    session: SessionDefinition,
    audioMode: FreeTimerAudioMode
  ) => void;
}

interface RhythmStepperConfig {
  field: Exclude<FreeTimerField, "targetValue">;
  label: string;
  hint: string;
  min: number;
  max: number;
  accent: "brand" | "warm";
}

const RHYTHM_STEPPERS: readonly RhythmStepperConfig[] = [
  {
    field: "inhaleSec",
    label: "Einatmen",
    hint: "Mind. 1 Sek.",
    min: FREE_TIMER_LIMITS.inhaleSec.min,
    max: FREE_TIMER_LIMITS.inhaleSec.max,
    accent: "brand",
  },
  {
    field: "holdInSec",
    label: "Halten",
    hint: "Nach dem Einatmen",
    min: FREE_TIMER_LIMITS.holdInSec.min,
    max: FREE_TIMER_LIMITS.holdInSec.max,
    accent: "warm",
  },
  {
    field: "exhaleSec",
    label: "Ausatmen",
    hint: "Mind. 1 Sek.",
    min: FREE_TIMER_LIMITS.exhaleSec.min,
    max: FREE_TIMER_LIMITS.exhaleSec.max,
    accent: "brand",
  },
  {
    field: "holdOutSec",
    label: "Pause",
    hint: "Nach dem Ausatmen",
    min: FREE_TIMER_LIMITS.holdOutSec.min,
    max: FREE_TIMER_LIMITS.holdOutSec.max,
    accent: "warm",
  },
];

function readPresetsFromDb(injectedDb?: AppDatabase): TimerPresetRecord[] {
  try {
    const db = injectedDb ?? getDatabase();
    return getTimerPresets(db);
  } catch {
    return [];
  }
}

function getInitialPreset(
  presets: readonly TimerPresetRecord[]
): TimerPresetRecord | null {
  return (
    presets.find((item) => item.preset_id === "default_vagus_reset") ??
    presets[0] ??
    null
  );
}

export default function FreeTimerScreen({
  db: injectedDb,
  onBack,
  onStartSession,
}: FreeTimerScreenProps = {}) {
  const colorScheme = useColorScheme();
  const palette = getThemePalette(colorScheme);
  const router = typeof useRouter === "function" ? useRouter() : null;

  const [presets, setPresets] = useState<TimerPresetRecord[]>(() =>
    readPresetsFromDb(injectedDb)
  );

  const initialPreset = useMemo(() => getInitialPreset(presets), []);

  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(
    initialPreset?.preset_id ?? null
  );
  const [inhaleSec, setInhaleSec] = useState<number>(
    initialPreset?.inhale_sec ?? 4
  );
  const [holdInSec, setHoldInSec] = useState<number>(
    initialPreset?.hold_in_sec ?? 0
  );
  const [exhaleSec, setExhaleSec] = useState<number>(
    initialPreset?.exhale_sec ?? 8
  );
  const [holdOutSec, setHoldOutSec] = useState<number>(
    initialPreset?.hold_out_sec ?? 0
  );
  const [targetType, setTargetType] = useState<TimerTargetType>(
    initialPreset?.target_type ?? "minutes"
  );
  const [targetValue, setTargetValue] = useState<number>(
    initialPreset?.target_value ?? 5
  );
  const [audioMode, setAudioMode] =
    useState<FreeTimerAudioMode>("chime_vibration");

  const [showSaveForm, setShowSaveForm] = useState(false);
  const [presetNameInput, setPresetNameInput] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const refreshPresets = useCallback(() => {
    setPresets(readPresetsFromDb(injectedDb));
  }, [injectedDb]);

  useEffect(() => {
    refreshPresets();
  }, [refreshPresets]);

  const onFocusRefresh = useCallback(() => {
    refreshPresets();
  }, [refreshPresets]);

  if (typeof useFocusEffect === "function") {
    useFocusEffect(onFocusRefresh);
  }

  const calculation = useMemo(
    () =>
      calculateFreeTimer({
        inhaleSec,
        holdInSec,
        exhaleSec,
        holdOutSec,
        targetType,
        targetValue,
      }),
    [inhaleSec, holdInSec, exhaleSec, holdOutSec, targetType, targetValue]
  );

  const activePreset = useMemo(
    () => presets.find((item) => item.preset_id === selectedPresetId) ?? null,
    [presets, selectedPresetId]
  );

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    router?.back();
  };

  const handleSelectPreset = (preset: TimerPresetRecord) => {
    setSelectedPresetId(preset.preset_id);
    setInhaleSec(preset.inhale_sec);
    setHoldInSec(preset.hold_in_sec);
    setExhaleSec(preset.exhale_sec);
    setHoldOutSec(preset.hold_out_sec);
    setTargetType(preset.target_type);
    setTargetValue(preset.target_value);
    setSaveNotice(null);
    setSaveError(null);
  };

  const handleDeletePreset = (preset: TimerPresetRecord) => {
    if (preset.is_default) {
      return;
    }
    try {
      const db = injectedDb ?? getDatabase();
      const deleted = deleteCustomTimerPreset(db, preset.preset_id);
      if (deleted) {
        if (selectedPresetId === preset.preset_id) {
          setSelectedPresetId(null);
        }
        refreshPresets();
        setSaveNotice(`Preset „${preset.label}“ entfernt.`);
      }
    } catch {
      setSaveError("Preset konnte nicht gelöscht werden.");
    }
  };

  const handleStepRhythm = (
    field: Exclude<FreeTimerField, "targetValue">,
    delta: number
  ) => {
    setSelectedPresetId(null);
    setSaveNotice(null);

    if (field === "inhaleSec") {
      setInhaleSec((prev) => stepFreeTimerValue("inhaleSec", prev, delta));
    } else if (field === "holdInSec") {
      setHoldInSec((prev) => stepFreeTimerValue("holdInSec", prev, delta));
    } else if (field === "exhaleSec") {
      setExhaleSec((prev) => stepFreeTimerValue("exhaleSec", prev, delta));
    } else if (field === "holdOutSec") {
      setHoldOutSec((prev) => stepFreeTimerValue("holdOutSec", prev, delta));
    }
  };

  const handleSelectTargetType = (nextType: TimerTargetType) => {
    if (nextType === targetType) {
      return;
    }
    setSelectedPresetId(null);
    setSaveNotice(null);
    setTargetType(nextType);
    setTargetValue((prev) =>
      stepFreeTimerValue("targetValue", prev, 0, nextType)
    );
  };

  const handleStepTargetValue = (delta: number) => {
    setSelectedPresetId(null);
    setSaveNotice(null);
    setTargetValue((prev) =>
      stepFreeTimerValue("targetValue", prev, delta, targetType)
    );
  };

  const handleOpenSaveForm = () => {
    setSaveError(null);
    setSaveNotice(null);
    setShowSaveForm((prev) => !prev);
  };

  const handleSavePreset = () => {
    const trimmed = presetNameInput.trim();
    if (trimmed.length === 0) {
      setSaveError("Bitte gib einen Namen für das Preset ein.");
      return;
    }

    try {
      const db = injectedDb ?? getDatabase();
      const saved = saveCustomTimerPreset(db, {
        label: trimmed,
        inhale_sec: inhaleSec,
        hold_in_sec: holdInSec,
        exhale_sec: exhaleSec,
        hold_out_sec: holdOutSec,
        target_type: targetType,
        target_value: targetValue,
      });

      refreshPresets();
      setSelectedPresetId(saved.preset_id);
      setPresetNameInput("");
      setSaveError(null);
      setShowSaveForm(false);
      setSaveNotice(`Preset „${saved.label}“ gespeichert.`);
    } catch {
      setSaveError("Preset konnte nicht gespeichert werden.");
    }
  };

  const handleStartTimer = () => {
    const session = buildFreeTimerSession({
      inhaleSec,
      holdInSec,
      exhaleSec,
      holdOutSec,
      targetType,
      targetValue,
      presetId: selectedPresetId,
      label: activePreset?.label,
      audioMode,
    });

    setPendingPlayerSession(session);

    if (onStartSession) {
      onStartSession(session, audioMode);
      return;
    }

    router?.push({
      pathname: "/player",
      params: {
        mode: "free_timer",
        sessionId: session.sessionId,
        audioMode,
      },
    });
  };

  const rhythmValues: Record<Exclude<FreeTimerField, "targetValue">, number> = {
    inhaleSec,
    holdInSec,
    exhaleSec,
    holdOutSec,
  };

  const targetLimits =
    targetType === "minutes"
      ? FREE_TIMER_LIMITS.targetMinutes
      : FREE_TIMER_LIMITS.targetRounds;

  return (
    <SafeAreaView className="flex-1 bg-canvas" edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          className="flex-1 bg-canvas"
          contentContainerClassName="px-6 pt-4 pb-10"
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Header */}
          <View className="mb-7 flex-row items-center">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Zurück"
              onPress={handleBack}
              className="mr-4 h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-surface active:opacity-80"
            >
              <ArrowLeft
                color={palette.textPrimary}
                size={20}
                strokeWidth={1.5}
              />
            </Pressable>
            <View className="flex-1">
              <Text className="font-sans-medium text-xs tracking-wide uppercase text-secondary">
                Atem-Konfigurator
              </Text>
              <Text className="mt-0.5 font-serif-semibold text-3xl text-primary">
                Freier Atemtimer
              </Text>
            </View>
          </View>

          {/* 1. Quick-Presets */}
          <View className="mb-6">
            <Text className="mb-3 font-sans-semibold text-sm text-primary">
              Quick-Presets
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="gap-3 pr-2"
            >
              {presets.map((preset) => {
                const isSelected = preset.preset_id === selectedPresetId;
                const ratioLabel = formatPresetBreathRatio(preset);
                const targetSummary = `${preset.target_value} ${
                  preset.target_type === "minutes" ? "Min." : "Runden"
                }`;

                return (
                  <View
                    key={preset.preset_id}
                    testID={`preset-card-${preset.preset_id}`}
                    className={`min-w-[164px] rounded-3xl border p-4 ${
                      isSelected
                        ? "border-brand-primary bg-brand-soft"
                        : "border-border-subtle bg-surface"
                    }`}
                  >
                    <View className="flex-row items-start justify-between gap-2">
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Preset ${preset.label} wählen`}
                        accessibilityState={{ selected: isSelected }}
                        onPress={() => handleSelectPreset(preset)}
                        className="flex-1 active:opacity-80"
                      >
                        <Text
                          numberOfLines={1}
                          className={`font-sans-semibold text-sm ${
                            isSelected ? "text-brand-primary" : "text-primary"
                          }`}
                        >
                          {preset.label}
                        </Text>
                        <Text
                          className={`mt-1.5 font-sans-semibold text-lg ${
                            isSelected ? "text-brand-primary" : "text-primary"
                          }`}
                          style={{ fontVariant: ["tabular-nums"] }}
                        >
                          {ratioLabel}
                        </Text>
                        <Text
                          className="mt-1 font-sans text-xs text-secondary"
                          style={{ fontVariant: ["tabular-nums"] }}
                        >
                          {targetSummary}
                        </Text>
                      </Pressable>

                      {!preset.is_default ? (
                        <Pressable
                          testID={`delete-preset-${preset.preset_id}`}
                          accessibilityRole="button"
                          accessibilityLabel={`Preset ${preset.label} löschen`}
                          onPress={() => handleDeletePreset(preset)}
                          className="h-8 w-8 items-center justify-center rounded-full border border-border-subtle bg-canvas active:opacity-80"
                        >
                          <Trash2
                            color={palette.statusWarning}
                            size={15}
                            strokeWidth={1.5}
                          />
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          </View>

          {/* 2. Eigener Rhythmus (4 Stepper) */}
          <View className="mb-5 rounded-3xl border border-border-subtle bg-surface p-5">
            <View className="mb-4 flex-row items-center justify-between">
              <View>
                <Text className="font-sans-semibold text-base text-primary">
                  Eigener Rhythmus
                </Text>
                <Text
                  className="mt-0.5 font-sans text-xs text-secondary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {calculation.cycleDurationSeconds} Sek. pro Zyklus
                </Text>
              </View>
              <View className="rounded-full bg-brand-soft px-3.5 py-1.5">
                <Text
                  testID="free-timer-ratio-preview"
                  className="font-sans-semibold text-sm text-brand-primary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {calculation.breathRatio}
                </Text>
              </View>
            </View>

            {RHYTHM_STEPPERS.map((stepper, index) => {
              const currentValue = rhythmValues[stepper.field];
              const isAtMin = currentValue <= stepper.min;
              const isAtMax = currentValue >= stepper.max;

              return (
                <View key={stepper.field}>
                  {index > 0 ? (
                    <View className="my-3 h-px bg-border-subtle" />
                  ) : null}
                  <View className="flex-row items-center justify-between">
                    <View className="flex-row items-center flex-1 mr-3">
                      <View
                        className={`mr-3 h-2.5 w-2.5 rounded-full ${
                          stepper.accent === "brand"
                            ? "bg-brand-primary"
                            : "bg-accent-warm"
                        }`}
                      />
                      <View>
                        <Text className="font-sans-semibold text-sm text-primary">
                          {stepper.label}
                        </Text>
                        <Text className="font-sans text-xs text-secondary">
                          {stepper.hint}
                        </Text>
                      </View>
                    </View>

                    <View className="flex-row items-center gap-3">
                      <Pressable
                        testID={`stepper-minus-${stepper.field}`}
                        accessibilityRole="button"
                        accessibilityLabel={`${stepper.label} verringern`}
                        disabled={isAtMin}
                        onPress={() => handleStepRhythm(stepper.field, -1)}
                        className={`h-10 w-10 items-center justify-center rounded-2xl border border-border-subtle bg-canvas active:opacity-80 ${
                          isAtMin ? "opacity-40" : ""
                        }`}
                      >
                        <Minus
                          color={palette.textPrimary}
                          size={16}
                          strokeWidth={1.5}
                        />
                      </Pressable>

                      <Text
                        testID={`stepper-value-${stepper.field}`}
                        className="min-w-[44px] text-center font-sans-semibold text-base text-primary"
                        style={{ fontVariant: ["tabular-nums"] }}
                      >
                        {currentValue} s
                      </Text>

                      <Pressable
                        testID={`stepper-plus-${stepper.field}`}
                        accessibilityRole="button"
                        accessibilityLabel={`${stepper.label} erhöhen`}
                        disabled={isAtMax}
                        onPress={() => handleStepRhythm(stepper.field, 1)}
                        className={`h-10 w-10 items-center justify-center rounded-2xl border border-border-subtle bg-canvas active:opacity-80 ${
                          isAtMax ? "opacity-40" : ""
                        }`}
                      >
                        <Plus
                          color={palette.textPrimary}
                          size={16}
                          strokeWidth={1.5}
                        />
                      </Pressable>
                    </View>
                  </View>
                </View>
              );
            })}
          </View>

          {/* 3. Ziel-Umschalter (Minuten / Runden) */}
          <View className="mb-5 rounded-3xl border border-border-subtle bg-surface p-5">
            <Text className="mb-3 font-sans-semibold text-base text-primary">
              Dauer &amp; Ziel
            </Text>

            <View className="flex-row rounded-2xl border border-border-subtle bg-canvas p-1">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Ziel in Minuten"
                accessibilityState={{ selected: targetType === "minutes" }}
                onPress={() => handleSelectTargetType("minutes")}
                className={`flex-1 items-center justify-center rounded-xl py-2.5 ${
                  targetType === "minutes" ? "bg-brand-soft" : ""
                }`}
              >
                <Text
                  className={`font-sans-semibold text-sm ${
                    targetType === "minutes"
                      ? "text-brand-primary"
                      : "text-secondary"
                  }`}
                >
                  Minuten
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Ziel in Runden"
                accessibilityState={{ selected: targetType === "rounds" }}
                onPress={() => handleSelectTargetType("rounds")}
                className={`flex-1 items-center justify-center rounded-xl py-2.5 ${
                  targetType === "rounds" ? "bg-brand-soft" : ""
                }`}
              >
                <Text
                  className={`font-sans-semibold text-sm ${
                    targetType === "rounds"
                      ? "text-brand-primary"
                      : "text-secondary"
                  }`}
                >
                  Runden
                </Text>
              </Pressable>
            </View>

            <View className="mt-4 flex-row items-center justify-between">
              <View>
                <Text className="font-sans-medium text-sm text-primary">
                  {targetType === "minutes" ? "Zeitdauer" : "Anzahl Runden"}
                </Text>
                <Text
                  testID="free-timer-total-duration"
                  className="mt-0.5 font-sans text-xs text-secondary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  Gesamtdauer {formatDurationMMSS(calculation.durationSeconds)}{" "}
                  ({formatDurationSummary(calculation.durationSeconds)})
                  {targetType === "minutes"
                    ? ` · ca. ${calculation.estimatedRounds} Runden`
                    : ""}
                </Text>
              </View>

              <View className="flex-row items-center gap-3">
                <Pressable
                  testID="stepper-minus-targetValue"
                  accessibilityRole="button"
                  accessibilityLabel="Zielwert verringern"
                  disabled={targetValue <= targetLimits.min}
                  onPress={() => handleStepTargetValue(-1)}
                  className={`h-10 w-10 items-center justify-center rounded-2xl border border-border-subtle bg-canvas active:opacity-80 ${
                    targetValue <= targetLimits.min ? "opacity-40" : ""
                  }`}
                >
                  <Minus
                    color={palette.textPrimary}
                    size={16}
                    strokeWidth={1.5}
                  />
                </Pressable>

                <Text
                  testID="stepper-value-targetValue"
                  className="min-w-[56px] text-center font-sans-semibold text-base text-primary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {targetValue} {targetType === "minutes" ? "Min." : "Rd."}
                </Text>

                <Pressable
                  testID="stepper-plus-targetValue"
                  accessibilityRole="button"
                  accessibilityLabel="Zielwert erhöhen"
                  disabled={targetValue >= targetLimits.max}
                  onPress={() => handleStepTargetValue(1)}
                  className={`h-10 w-10 items-center justify-center rounded-2xl border border-border-subtle bg-canvas active:opacity-80 ${
                    targetValue >= targetLimits.max ? "opacity-40" : ""
                  }`}
                >
                  <Plus
                    color={palette.textPrimary}
                    size={16}
                    strokeWidth={1.5}
                  />
                </Pressable>
              </View>
            </View>
          </View>

          {/* 4. Audio-Option (Vorbereitung für Phase 3) */}
          <View className="mb-5 rounded-3xl border border-border-subtle bg-surface p-5">
            <Text className="font-sans-semibold text-base text-primary">
              Audio-Begleitung
            </Text>
            <Text className="mt-1 font-sans text-xs leading-5 text-secondary">
              Voreinstellung für ruhige Taktführung ohne Blick aufs Display.
            </Text>

            <View className="mt-3.5 flex-row gap-3">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Klang-Cues / Vibration"
                accessibilityState={{
                  selected: audioMode === "chime_vibration",
                }}
                onPress={() => setAudioMode("chime_vibration")}
                className={`flex-1 rounded-2xl border p-3.5 active:opacity-80 ${
                  audioMode === "chime_vibration"
                    ? "border-brand-primary bg-brand-soft"
                    : "border-border-subtle bg-canvas"
                }`}
              >
                <Bell
                  color={
                    audioMode === "chime_vibration"
                      ? palette.brandPrimary
                      : palette.textSecondary
                  }
                  size={18}
                  strokeWidth={1.5}
                />
                <Text
                  className={`mt-2 font-sans-semibold text-xs leading-4 ${
                    audioMode === "chime_vibration"
                      ? "text-brand-primary"
                      : "text-primary"
                  }`}
                >
                  Klang-Cues / Vibration
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Dezente Ansagen"
                accessibilityState={{
                  selected: audioMode === "subtle_voice",
                }}
                onPress={() => setAudioMode("subtle_voice")}
                className={`flex-1 rounded-2xl border p-3.5 active:opacity-80 ${
                  audioMode === "subtle_voice"
                    ? "border-brand-primary bg-brand-soft"
                    : "border-border-subtle bg-canvas"
                }`}
              >
                <Volume2
                  color={
                    audioMode === "subtle_voice"
                      ? palette.brandPrimary
                      : palette.textSecondary
                  }
                  size={18}
                  strokeWidth={1.5}
                />
                <Text
                  className={`mt-2 font-sans-semibold text-xs leading-4 ${
                    audioMode === "subtle_voice"
                      ? "text-brand-primary"
                      : "text-primary"
                  }`}
                >
                  Dezente Ansagen
                </Text>
              </Pressable>
            </View>
          </View>

          {/* 5. Favorit speichern (Sekundärer Button + Inline-Formular) */}
          {showSaveForm ? (
            <View
              testID="save-preset-form"
              className="mb-5 rounded-3xl border border-border-subtle bg-surface p-5"
            >
              <Text className="font-sans-semibold text-sm text-primary">
                Eigenes Preset speichern
              </Text>
              <TextInput
                testID="preset-name-input"
                accessibilityLabel="Preset-Name"
                value={presetNameInput}
                onChangeText={(text) => {
                  setPresetNameInput(text);
                  if (saveError) setSaveError(null);
                }}
                placeholder="Name, z. B. Abend-Reset"
                placeholderTextColor={palette.textSecondary}
                className="mt-3 rounded-2xl border border-border-subtle bg-canvas px-4 py-3 font-sans text-sm text-primary"
                maxLength={40}
                returnKeyType="done"
                onSubmitEditing={handleSavePreset}
              />

              {saveError ? (
                <Text
                  testID="save-preset-error"
                  className="mt-2 font-sans text-xs text-status-warning"
                >
                  {saveError}
                </Text>
              ) : null}

              <View className="mt-4 flex-row gap-3">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Speichern abbrechen"
                  onPress={() => {
                    setShowSaveForm(false);
                    setSaveError(null);
                  }}
                  className="flex-1 items-center justify-center rounded-2xl border border-border-subtle bg-canvas py-3"
                >
                  <Text className="font-sans-medium text-sm text-primary">
                    Abbrechen
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Preset speichern"
                  onPress={handleSavePreset}
                  className="flex-1 items-center justify-center rounded-2xl bg-brand-primary py-3"
                >
                  <Text className="font-sans-semibold text-sm text-bg-canvas">
                    Speichern
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {saveNotice ? (
            <View
              testID="save-preset-notice"
              className="mb-4 rounded-2xl bg-brand-soft px-4 py-3"
            >
              <Text className="font-sans-medium text-xs text-brand-primary">
                {saveNotice}
              </Text>
            </View>
          ) : null}

          {/* Aktionsbereich: Sekundärer Favoriten-Button & Primärer Start-Button */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Als Preset speichern"
            onPress={handleOpenSaveForm}
            className="mb-3 flex-row items-center justify-center rounded-2xl border border-border-subtle bg-surface px-5 py-3.5 active:opacity-80"
          >
            <Bookmark
              color={palette.textPrimary}
              size={18}
              strokeWidth={1.5}
              style={{ marginRight: 8 }}
            />
            <Text className="font-sans-medium text-sm text-primary">
              Als Preset speichern
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Atemtimer starten"
            onPress={handleStartTimer}
            className="flex-row items-center justify-center rounded-2xl bg-brand-primary px-6 py-4 active:opacity-90"
          >
            <Play
              color={palette.bgCanvas}
              size={18}
              strokeWidth={1.5}
              style={{ marginRight: 10 }}
            />
            <Text className="font-sans-semibold text-base text-bg-canvas">
              Atemtimer starten
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

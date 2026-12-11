import { useLocalSearchParams, useRouter } from "expo-router";
import { AlertTriangle, ArrowLeft, Play, Wind } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ExerciseAnimation } from "@/components/ExerciseAnimation";
import { useColorScheme } from "@/components/useColorScheme";
import { getThemePalette } from "@/constants/theme";
import {
  getDatabase,
  getExerciseById,
  getProgressionsForExercise,
  type AppDatabase,
  type ExerciseRecord,
} from "@/db";
import {
  SINGLE_EXERCISE_DURATION_OPTIONS,
  buildSingleExerciseSession,
  formatCategoryLabel,
  formatContraindicationLabel,
  formatDifficultyLabel,
  formatGoalLabel,
  resolveInitialBreathRatio,
  setPendingPlayerSession,
  type SessionDefinition,
} from "@/engine";

export interface ExerciseDetailScreenProps {
  /** Optionale Übungs-ID (Standard: aus Expo-Router-Param `id`). */
  exerciseId?: string;
  /** Optionale Drizzle-DB-Instanz (Standard: lokale Expo-SQLite-Instanz). */
  db?: AppDatabase;
  /** Optionaler Zurück-Callback (Standard: router.back()). */
  onBack?: () => void;
  /** Optionaler Start-Callback (Standard: Navigation zu /player im Modus single_exercise). */
  onStartSession?: (session: SessionDefinition) => void;
}

interface ExerciseDetailData {
  exercise: ExerciseRecord | null;
  initialBreathRatio: string | null;
}

function loadExerciseDetail(
  injectedDb: AppDatabase | undefined,
  exerciseId: string | undefined
): ExerciseDetailData {
  if (!exerciseId) {
    return { exercise: null, initialBreathRatio: null };
  }

  try {
    const db = injectedDb ?? getDatabase();
    const exercise = getExerciseById(db, exerciseId);
    if (!exercise) {
      return { exercise: null, initialBreathRatio: null };
    }
    const progressions = getProgressionsForExercise(db, exercise.exercise_id);
    const initialBreathRatio = resolveInitialBreathRatio(progressions);
    return { exercise, initialBreathRatio };
  } catch {
    return { exercise: null, initialBreathRatio: null };
  }
}

export default function ExerciseDetailScreen({
  exerciseId: injectedExerciseId,
  db: injectedDb,
  onBack,
  onStartSession,
}: ExerciseDetailScreenProps = {}) {
  const colorScheme = useColorScheme();
  const palette = getThemePalette(colorScheme);
  const router = typeof useRouter === "function" ? useRouter() : null;
  const params =
    typeof useLocalSearchParams === "function"
      ? useLocalSearchParams<{ id?: string | string[] }>()
      : {};

  const routeId =
    typeof params.id === "string"
      ? params.id
      : Array.isArray(params.id)
        ? params.id[0]
        : undefined;
  const resolvedId = injectedExerciseId ?? routeId;

  const { exercise, initialBreathRatio } = useMemo(
    () => loadExerciseDetail(injectedDb, resolvedId),
    [injectedDb, resolvedId]
  );

  const [selectedMinutes, setSelectedMinutes] = useState<number>(5);

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    router?.back();
  };

  const handleStartExercise = () => {
    if (!exercise) {
      return;
    }

    const session = buildSingleExerciseSession({
      exercise,
      durationMinutes: selectedMinutes,
      breathRatio: initialBreathRatio,
    });

    setPendingPlayerSession(session);

    if (onStartSession) {
      onStartSession(session);
      return;
    }

    router?.push({
      pathname: "/player",
      params: {
        mode: "single_exercise",
        sessionId: session.sessionId,
      },
    });
  };

  if (!exercise) {
    return (
      <SafeAreaView className="flex-1 bg-canvas px-6 justify-center">
        <View className="items-center rounded-3xl border border-border-subtle bg-surface p-6">
          <Text className="text-center font-serif-semibold text-xl text-primary">
            Übung nicht gefunden
          </Text>
          <Text className="mt-2 text-center font-sans text-sm leading-6 text-secondary">
            Die ausgewählte Übung konnte im lokalen Katalog nicht geladen
            werden.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Zurück zum Katalog"
            onPress={handleBack}
            className="mt-6 w-full items-center justify-center rounded-2xl bg-brand-primary px-5 py-4 active:opacity-90"
          >
            <Text className="font-sans-semibold text-base text-bg-canvas">
              Zurück zum Katalog
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const difficultyDots = [1, 2, 3, 4, 5] as const;

  return (
    <SafeAreaView className="flex-1 bg-canvas" edges={["top", "bottom"]}>
      <ScrollView
        className="flex-1 bg-canvas"
        contentContainerClassName="px-6 pt-4 pb-10"
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View className="mb-6 flex-row items-center justify-between">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Zurück"
            onPress={handleBack}
            className="h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-surface active:opacity-80"
          >
            <ArrowLeft
              color={palette.textPrimary}
              size={20}
              strokeWidth={1.5}
            />
          </Pressable>

          <View className="rounded-full bg-brand-soft px-3.5 py-1.5">
            <Text className="font-sans-medium text-xs text-brand-primary">
              {formatCategoryLabel(exercise.category)}
            </Text>
          </View>
        </View>

        {/* Titel in Lora + optionaler Sanskrit-Name */}
        <View className="mb-6">
          <Text
            testID="exercise-detail-title"
            className="font-serif-semibold text-3xl leading-10 text-primary"
          >
            {exercise.name_de}
          </Text>
          {exercise.name_sanskrit ? (
            <Text
              testID="exercise-detail-sanskrit"
              className="mt-1.5 font-sans text-sm text-secondary"
            >
              {exercise.name_sanskrit}
            </Text>
          ) : null}
        </View>

        {/* Minimalistische Vektor-Bewegungs-Vorschau (DESIGN_SYSTEM.md 3C) */}
        <View className="mb-5">
          <ExerciseAnimation
            testID="exercise-detail-animation"
            animationKey={exercise.exercise_id}
            width={260}
            height={180}
          />
        </View>

        {/* Metadaten: Schwierigkeitsgrad, Zielregionen, Ziele & Atemrhythmus */}
        <View className="mb-5 rounded-3xl border border-border-subtle bg-surface p-5">
          <View className="flex-row items-center justify-between">
            <Text className="font-sans-medium text-xs tracking-wide uppercase text-secondary">
              Schwierigkeitsgrad
            </Text>
            <View className="flex-row items-center gap-1.5">
              {difficultyDots.map((level) => (
                <View
                  key={level}
                  className={`h-2 w-2 rounded-full ${
                    level <= exercise.difficulty
                      ? "bg-brand-primary"
                      : "bg-border-subtle"
                  }`}
                />
              ))}
            </View>
          </View>
          <Text
            testID="exercise-detail-difficulty"
            className="mt-1.5 font-sans-semibold text-base text-primary"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {formatDifficultyLabel(exercise.difficulty)}
          </Text>

          <View className="my-4 h-px bg-border-subtle" />

          <Text className="font-sans-medium text-xs tracking-wide uppercase text-secondary">
            Zielregionen
          </Text>
          <View className="mt-2.5 flex-row flex-wrap gap-2">
            {exercise.target_areas.map((area) => (
              <View
                key={area}
                className="rounded-2xl border border-border-subtle bg-canvas px-3 py-1.5"
              >
                <Text className="font-sans-medium text-xs text-primary">
                  {area}
                </Text>
              </View>
            ))}
          </View>

          <View className="my-4 h-px bg-border-subtle" />

          <Text className="font-sans-medium text-xs tracking-wide uppercase text-secondary">
            Fokus &amp; Ziele
          </Text>
          <View className="mt-2.5 flex-row flex-wrap gap-2">
            {exercise.goals.map((goal) => (
              <View
                key={goal}
                className="rounded-full bg-brand-soft px-3 py-1"
              >
                <Text className="font-sans-medium text-xs text-brand-primary">
                  {formatGoalLabel(goal)}
                </Text>
              </View>
            ))}
          </View>

          {initialBreathRatio ? (
            <>
              <View className="my-4 h-px bg-border-subtle" />
              <View className="flex-row items-center justify-between">
                <View className="flex-row items-center">
                  <Wind
                    color={palette.brandPrimary}
                    size={16}
                    strokeWidth={1.5}
                    style={{ marginRight: 8 }}
                  />
                  <Text className="font-sans-medium text-xs tracking-wide uppercase text-secondary">
                    Atemrhythmus (Einstieg)
                  </Text>
                </View>
                <Text
                  testID="exercise-detail-breath-ratio"
                  className="font-sans-semibold text-sm text-brand-primary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {initialBreathRatio}
                </Text>
              </View>
            </>
          ) : null}
        </View>

        {/* Kontraindikationen in status-warning (nur wenn vorhanden) */}
        {exercise.contraindications.length > 0 ? (
          <View
            testID="contraindications-card"
            className="mb-5 rounded-3xl border border-status-warning bg-surface p-5"
          >
            <View className="flex-row items-center">
              <AlertTriangle
                color={palette.statusWarning}
                size={18}
                strokeWidth={1.5}
                style={{ marginRight: 8 }}
              />
              <Text className="font-sans-semibold text-base text-status-warning">
                Kontraindikationen &amp; Hinweise
              </Text>
            </View>
            <Text className="mt-1.5 font-sans text-xs leading-5 text-secondary">
              Bei folgenden Beschwerden sollte diese Übung nicht oder nur nach
              ärztlicher Rücksprache durchgeführt werden:
            </Text>
            <View className="mt-3 gap-1.5">
              {exercise.contraindications.map((slug) => (
                <View key={slug} className="flex-row items-start">
                  <View className="mt-2 mr-2.5 h-1.5 w-1.5 rounded-full bg-status-warning" />
                  <Text className="flex-1 font-sans-medium text-sm leading-5 text-primary">
                    {formatContraindicationLabel(slug)}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {/* Anatomische Cues Vorschau */}
        <View
          testID="anatomical-cues-card"
          className="mb-5 rounded-3xl border border-border-subtle bg-surface p-5"
        >
          <Text className="font-sans-semibold text-base text-primary">
            Anatomische Ausführung
          </Text>
          <View className="mt-3 gap-3">
            {exercise.anatomical_cues.map((cue, index) => (
              <View key={`${exercise.exercise_id}_cue_${index}`} className="flex-row items-start">
                <Text
                  className="mr-3 w-5 font-sans-semibold text-sm text-brand-primary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {index + 1}.
                </Text>
                <Text className="flex-1 font-sans text-sm leading-6 text-primary">
                  {cue}
                </Text>
              </View>
            ))}
          </View>
        </View>

        {/* Dauer-Auswahl */}
        <View className="mb-6 rounded-3xl border border-border-subtle bg-surface p-5">
          <Text className="font-sans-semibold text-base text-primary">
            Dauer wählen
          </Text>
          <Text className="mt-1 font-sans text-xs leading-5 text-secondary">
            {initialBreathRatio
              ? `Der Session-Player führt dich mit dem Atemrhythmus ${initialBreathRatio} durch die gewählte Zeit.`
              : "Der Session-Player begleitet dich im ruhigen Timer-Modus durch die Übung."}
          </Text>

          <View className="mt-4 flex-row gap-3">
            {SINGLE_EXERCISE_DURATION_OPTIONS.map((minutes) => {
              const isSelected = selectedMinutes === minutes;
              return (
                <Pressable
                  key={minutes}
                  testID={`duration-chip-${minutes}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${minutes} Minuten`}
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => setSelectedMinutes(minutes)}
                  className={`min-h-[56px] flex-1 items-center justify-center rounded-2xl border px-3 py-3 active:opacity-80 ${
                    isSelected
                      ? "border-brand-primary bg-brand-soft"
                      : "border-border-subtle bg-canvas"
                  }`}
                >
                  <Text
                    className={`font-sans-semibold text-base ${
                      isSelected ? "text-brand-primary" : "text-primary"
                    }`}
                    style={{ fontVariant: ["tabular-nums"] }}
                  >
                    {minutes} Min.
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Primärer Start-Button */}
        <Pressable
          testID="start-single-exercise-button"
          accessibilityRole="button"
          accessibilityLabel={`Übung starten (${selectedMinutes} Minuten)`}
          onPress={handleStartExercise}
          className="flex-row items-center justify-center rounded-2xl bg-brand-primary px-6 py-4 active:opacity-90"
        >
          <Play
            color={palette.bgCanvas}
            size={18}
            strokeWidth={1.5}
            style={{ marginRight: 10 }}
          />
          <Text
            className="font-sans-semibold text-base text-bg-canvas"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            Übung starten · {selectedMinutes} Min.
          </Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

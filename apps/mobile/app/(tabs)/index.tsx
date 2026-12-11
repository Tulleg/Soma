import { useFocusEffect, useRouter } from "expo-router";
import {
  ChevronRight,
  Compass,
  Play,
  SlidersHorizontal,
  Wind,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useColorScheme } from "@/components/useColorScheme";
import { getThemePalette } from "@/constants/theme";
import {
  getActiveUserPlan,
  getAllExercises,
  getAllProgressions,
  getDatabase,
  getUserProfile,
  type AppDatabase,
  type ExerciseRecord,
  type ProgressionRecord,
  type UserPlanRecord,
  type UserProfileRecord,
} from "@/db";
import {
  DAILY_MOOD_OPTIONS,
  STRESS_RATING_VALUES,
  adaptSessionForMood,
  buildStarterSessionFromDb,
  formatDurationMMSS,
  getActiveSessionState,
  getNextPlanSessionDefinition,
  getSessionDurationMinutes,
  getSessionLogs,
  resolveSessionById,
  setPendingPlayerSession,
  type ActiveSessionStateRecord,
  type DailyMood,
  type SessionDefinition,
  type StressRating,
} from "@/engine";

export interface HeuteScreenProps {
  planWeek?: number;
  planFocus?: string;
  sessionMinutes?: number;
  pausedRemainingLabel?: string | null;
  db?: AppDatabase;
  onStartSession?: () => void;
  onOpenFreeTimer?: () => void;
  onOpenSingleExercises?: () => void;
  onOpenOnboarding?: () => void;
}

interface HeuteDbState {
  persistedSession: ActiveSessionStateRecord | null;
  starterSession: SessionDefinition | null;
  activePlan: UserPlanRecord | null;
  nextPlanSession: SessionDefinition | null;
  nextPlanSessionFocus: string | null;
  nextPlanWeekFocus: string | null;
  nextPlanBreathRatio: string | null;
  userProfile: UserProfileRecord | null;
  allExercises: ExerciseRecord[];
  allProgressions: ProgressionRecord[];
}

function readHeuteDbState(injectedDb?: AppDatabase): HeuteDbState {
  try {
    const db = injectedDb ?? getDatabase();
    const persistedSession = getActiveSessionState(db);
    const activePlan = getActiveUserPlan(db);
    const userProfile = getUserProfile(db);
    const allExercises = getAllExercises(db);
    const allProgressions = getAllProgressions(db);

    let nextPlanSession: SessionDefinition | null = null;
    let nextPlanSessionFocus: string | null = null;
    let nextPlanWeekFocus: string | null = null;
    let nextPlanBreathRatio: string | null = null;

    if (activePlan) {
      const logs = getSessionLogs(db);
      const next = getNextPlanSessionDefinition(db, activePlan, logs);
      if (next) {
        nextPlanSession = next.sessionDefinition;
        nextPlanSessionFocus = next.planSession.focus;
        nextPlanWeekFocus = next.weekFocus;
        nextPlanBreathRatio =
          next.sessionDefinition.blocks.find(
            (block) => block.breathRatio !== null
          )?.breathRatio ?? null;
      }
    }

    const starterSession = nextPlanSession
      ? null
      : buildStarterSessionFromDb(db);

    return {
      persistedSession,
      starterSession,
      activePlan,
      nextPlanSession,
      nextPlanSessionFocus,
      nextPlanWeekFocus,
      nextPlanBreathRatio,
      userProfile,
      allExercises,
      allProgressions,
    };
  } catch {
    return {
      persistedSession: null,
      starterSession: null,
      activePlan: null,
      nextPlanSession: null,
      nextPlanSessionFocus: null,
      nextPlanWeekFocus: null,
      nextPlanBreathRatio: null,
      userProfile: null,
      allExercises: [],
      allProgressions: [],
    };
  }
}

export default function HeuteScreen({
  planWeek,
  planFocus,
  sessionMinutes,
  pausedRemainingLabel,
  db: injectedDb,
  onStartSession,
  onOpenFreeTimer,
  onOpenSingleExercises,
  onOpenOnboarding,
}: HeuteScreenProps = {}) {
  const colorScheme = useColorScheme();
  const palette = getThemePalette(colorScheme);
  const router = typeof useRouter === "function" ? useRouter() : null;

  const [dbState, setDbState] = useState<HeuteDbState>(() =>
    readHeuteDbState(injectedDb)
  );
  const [selectedMood, setSelectedMood] = useState<DailyMood>("normal");
  const [stressBefore, setStressBefore] = useState<StressRating | null>(null);
  const [stressManuallySelected, setStressManuallySelected] = useState(false);

  const refreshFromDb = useCallback(() => {
    setDbState(readHeuteDbState(injectedDb));
  }, [injectedDb]);

  useEffect(() => {
    refreshFromDb();
  }, [refreshFromDb]);

  const onFocusRefresh = useCallback(() => {
    refreshFromDb();
  }, [refreshFromDb]);

  if (typeof useFocusEffect === "function") {
    useFocusEffect(onFocusRefresh);
  }

  const persisted = dbState.persistedSession;
  const hasPausedSession =
    persisted !== null &&
    (persisted.status === "paused" || persisted.status === "running");

  const resolvedPausedLabel =
    pausedRemainingLabel !== undefined
      ? pausedRemainingLabel
      : hasPausedSession
        ? formatDurationMMSS(persisted.remaining_seconds)
        : null;

  const activeSessionCandidate =
    dbState.nextPlanSession ?? dbState.starterSession;

  const adaptedSessionResult = useMemo(() => {
    if (!activeSessionCandidate || hasPausedSession) {
      return null;
    }
    return adaptSessionForMood(
      activeSessionCandidate,
      selectedMood,
      dbState.allExercises,
      dbState.userProfile?.contraindications ?? [],
      { progressions: dbState.allProgressions }
    );
  }, [
    activeSessionCandidate,
    hasPausedSession,
    selectedMood,
    dbState.allExercises,
    dbState.allProgressions,
    dbState.userProfile?.contraindications,
  ]);

  const effectiveSessionToStart =
    adaptedSessionResult?.session ?? activeSessionCandidate;

  const isMoodAdapted =
    !hasPausedSession && selectedMood !== "normal" && adaptedSessionResult !== null;

  const fallbackAdaptedSummary =
    !hasPausedSession && selectedMood !== "normal" && adaptedSessionResult === null
      ? selectedMood === "high_stress"
        ? "Angepasst: 10 Min. · Fokus Nervensystem-Reset"
        : "Angepasst: 10 Min. · Fokus Kompakte Kernroutine"
      : null;

  const resolvedAdaptedSummary = isMoodAdapted
    ? adaptedSessionResult.summaryLabel
    : fallbackAdaptedSummary;

  const resolvedPlanWeek = planWeek ?? dbState.activePlan?.current_week ?? 1;

  const resolvedPlanFocus =
    planFocus ??
    dbState.nextPlanWeekFocus ??
    dbState.starterSession?.title ??
    "Grundlagen Atmung & Mobilität";

  const resolvedSessionMinutes = isMoodAdapted
    ? adaptedSessionResult.durationMinutes
    : (sessionMinutes ??
      (activeSessionCandidate
        ? getSessionDurationMinutes(activeSessionCandidate)
        : 15));

  const resolvedBreathRatio = useMemo(() => {
    if (hasPausedSession) {
      return null;
    }
    if (isMoodAdapted) {
      return (
        adaptedSessionResult.session.blocks.find(
          (block) => block.breathRatio !== null
        )?.breathRatio ?? null
      );
    }
    return dbState.nextPlanBreathRatio;
  }, [
    hasPausedSession,
    isMoodAdapted,
    adaptedSessionResult,
    dbState.nextPlanBreathRatio,
  ]);

  const resolvedHeroDescription = isMoodAdapted
    ? selectedMood === "high_stress"
      ? "Anstrengende Haltungen sind heute pausiert — ruhige Atemführung und gezielte Entspannung stehen im Fokus."
      : "Kompakt gekürzte Kernsequenz mit mindestens einer Atem- und einer Fokusübung für wenig Zeit."
    : dbState.nextPlanSession && dbState.nextPlanSessionFocus
      ? dbState.nextPlanSessionFocus
      : "Geführte Atemregulation, ruhige Gelenkmobilisation und bewusste Entspannung — vollständig offline verfügbar.";

  const handleSelectMood = (mood: DailyMood) => {
    setSelectedMood(mood);
    if (mood === "high_stress") {
      if (!stressManuallySelected || stressBefore === null) {
        setStressBefore(4);
      }
    } else if (!stressManuallySelected) {
      setStressBefore(null);
    }
  };

  const handleToggleStressBefore = (rating: StressRating) => {
    setStressManuallySelected(true);
    setStressBefore((prev) => (prev === rating ? null : rating));
  };

  const ctaLabel = resolvedPausedLabel
    ? `Fortsetzen bei ${resolvedPausedLabel}`
    : "Einheit starten";

  const handleStartOrResume = () => {
    if (onStartSession) {
      onStartSession();
      return;
    }

    try {
      const db = injectedDb ?? getDatabase();
      if (hasPausedSession && persisted) {
        const session = resolveSessionById(
          db,
          persisted.session_id,
          persisted.mode
        );
        if (session) {
          setPendingPlayerSession(session);
        }
        router?.push({
          pathname: "/player",
          params: {
            resume: "1",
            sessionId: persisted.session_id,
            mode: persisted.mode,
          },
        });
        return;
      }

      if (effectiveSessionToStart) {
        setPendingPlayerSession({
          ...effectiveSessionToStart,
          stressBefore,
        });
        router?.push("/player");
        return;
      }

      const starter =
        dbState.starterSession ?? buildStarterSessionFromDb(db);
      if (starter) {
        const adaptedStarter = adaptSessionForMood(
          starter,
          selectedMood,
          dbState.allExercises,
          dbState.userProfile?.contraindications ?? [],
          { progressions: dbState.allProgressions }
        );
        setPendingPlayerSession({
          ...adaptedStarter.session,
          stressBefore,
        });
      }
      router?.push("/player");
    } catch {
      router?.push("/player");
    }
  };

  const handleOpenFreeTimer = () => {
    if (onOpenFreeTimer) {
      onOpenFreeTimer();
      return;
    }
    router?.push("/free-timer");
  };

  const handleOpenSingleExercises = () => {
    if (onOpenSingleExercises) {
      onOpenSingleExercises();
      return;
    }
    router?.push("/exercises");
  };

  const handleOpenOnboarding = () => {
    if (onOpenOnboarding) {
      onOpenOnboarding();
      return;
    }
    router?.push("/onboarding");
  };

  return (
    <SafeAreaView className="flex-1 bg-canvas" edges={["top"]}>
      <ScrollView
        className="flex-1 bg-canvas"
        contentContainerClassName="px-6 pt-6 pb-12"
        showsVerticalScrollIndicator={false}
      >
        {/* Header: Kurze, nüchterne Begrüßung + aktuelle Plan-Woche */}
        <View className="mb-8">
          <Text
            testID="heute-week-header"
            className="font-sans-medium text-sm tracking-wide text-secondary"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            Woche {resolvedPlanWeek} · {resolvedPlanFocus}
          </Text>
          <Text className="mt-1.5 font-serif-semibold text-3xl text-primary">
            Heute
          </Text>
        </View>

        {/* Hero-Fokus-Karte */}
        <View className="rounded-3xl border border-border-subtle bg-surface p-6">
          <View className="flex-row flex-wrap items-center gap-2">
            <View className="self-start rounded-full bg-brand-soft px-3.5 py-1.5">
              <Text
                className="font-sans-medium text-xs text-brand-primary"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                Tagesfokus · Woche {resolvedPlanWeek}
              </Text>
            </View>
            {resolvedBreathRatio && !hasPausedSession ? (
              <View className="self-start rounded-full border border-border-subtle bg-canvas px-3 py-1.5">
                <Text
                  testID="heute-breath-ratio-badge"
                  className="font-sans-medium text-xs text-secondary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  Takt {resolvedBreathRatio}
                </Text>
              </View>
            ) : null}
          </View>

          <Text
            testID="heute-hero-title"
            className="mt-4 font-serif-semibold text-2xl leading-8 text-primary"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            Deine heutige Einheit · {resolvedSessionMinutes} Min.
          </Text>

          {resolvedAdaptedSummary ? (
            <View className="mt-2 self-start rounded-2xl bg-brand-soft px-3.5 py-1.5">
              <Text
                testID="heute-adapted-summary"
                className="font-sans-medium text-xs text-brand-primary"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {resolvedAdaptedSummary}
              </Text>
            </View>
          ) : null}

          {!isMoodAdapted && dbState.nextPlanSession?.title && !hasPausedSession ? (
            <Text
              testID="heute-plan-session-title"
              className="mt-1.5 font-sans-medium text-sm text-primary"
            >
              {dbState.nextPlanSession.title}
            </Text>
          ) : null}

          <Text className="mt-2 font-sans text-sm leading-6 text-secondary">
            {resolvedHeroDescription}
          </Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={ctaLabel}
            onPress={handleStartOrResume}
            className="mt-6 flex-row items-center justify-center rounded-2xl bg-brand-primary px-5 py-4 active:opacity-90"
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
              {ctaLabel}
            </Text>
          </Pressable>

          {dbState.userProfile === null ? (
            <Pressable
              testID="heute-onboarding-cta"
              accessibilityRole="button"
              accessibilityLabel="Persönlichen Plan einrichten"
              onPress={handleOpenOnboarding}
              className="mt-4 flex-row items-center justify-between rounded-2xl border border-border-subtle bg-canvas px-4 py-3.5 active:opacity-85"
            >
              <View className="flex-row items-center flex-1 mr-3">
                <View className="mr-3 h-9 w-9 items-center justify-center rounded-xl bg-brand-soft">
                  <SlidersHorizontal
                    color={palette.brandPrimary}
                    size={18}
                    strokeWidth={1.5}
                  />
                </View>
                <View className="flex-1">
                  <Text className="font-sans-semibold text-sm text-primary">
                    Persönlichen Plan einrichten
                  </Text>
                  <Text className="mt-0.5 font-sans text-xs text-secondary">
                    5 kurze Fragen für Ziele &amp; Zeitbudget
                  </Text>
                </View>
              </View>
              <ChevronRight
                color={palette.textSecondary}
                size={18}
                strokeWidth={1.5}
              />
            </Pressable>
          ) : null}
        </View>

        {/* Quick-Action-Grid (2 Spalten) */}
        <View className="mt-5 flex-row gap-4">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Freier Atemtimer"
            onPress={handleOpenFreeTimer}
            className="flex-1 rounded-3xl border border-border-subtle bg-surface p-5 active:opacity-90"
          >
            <View className="h-11 w-11 items-center justify-center rounded-2xl bg-brand-soft">
              <Wind color={palette.brandPrimary} size={22} strokeWidth={1.5} />
            </View>
            <Text className="mt-4 font-sans-semibold text-base text-primary">
              Freier Atemtimer
            </Text>
            <Text className="mt-1 font-sans text-xs leading-5 text-secondary">
              Eigener Rhythmus &amp; Presets
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Einzelübungen"
            onPress={handleOpenSingleExercises}
            className="flex-1 rounded-3xl border border-border-subtle bg-surface p-5 active:opacity-90"
          >
            <View className="h-11 w-11 items-center justify-center rounded-2xl bg-brand-soft">
              <Compass
                color={palette.brandPrimary}
                size={22}
                strokeWidth={1.5}
              />
            </View>
            <Text className="mt-4 font-sans-semibold text-base text-primary">
              Einzelübungen
            </Text>
            <Text className="mt-1 font-sans text-xs leading-5 text-secondary">
              Nach Ziel &amp; Kategorie filtern
            </Text>
          </Pressable>
        </View>

        {/* Tagesform-Check (DESIGN_SYSTEM.md Abschnitt 3A): schmale, ruhige Zeile */}
        <View
          testID="heute-daily-mood-section"
          className="mt-5 rounded-3xl border border-border-subtle bg-surface p-5"
        >
          <Text className="font-sans-medium text-xs uppercase tracking-wider text-secondary">
            Tagesform
          </Text>

          <View className="mt-3 flex-row gap-2.5">
            {DAILY_MOOD_OPTIONS.map((option) => {
              const isSelected = selectedMood === option.value;
              return (
                <Pressable
                  key={option.value}
                  testID={`heute-mood-chip-${option.value}`}
                  accessibilityRole="button"
                  accessibilityLabel={option.label}
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => handleSelectMood(option.value)}
                  className={`flex-1 items-center justify-center rounded-2xl border px-3 py-2.5 active:opacity-85 ${
                    isSelected
                      ? "border-brand-primary bg-brand-soft"
                      : "border-border-subtle bg-canvas"
                  }`}
                >
                  <Text
                    className={`font-sans-medium text-xs ${
                      isSelected ? "text-brand-primary" : "text-secondary"
                    }`}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Optionaler 1-Tipp-Wert für stress_before (1–5) */}
          <View className="mt-3.5 flex-row items-center justify-between border-t border-border-subtle pt-3">
            <Text className="font-sans text-xs text-secondary">
              Stresslevel davor (optional)
            </Text>
            <View className="flex-row items-center gap-1.5">
              {STRESS_RATING_VALUES.map((rating) => {
                const isSelected = stressBefore === rating;
                return (
                  <Pressable
                    key={rating}
                    testID={`heute-stress-before-${rating}`}
                    accessibilityRole="button"
                    accessibilityLabel={`Stresslevel davor ${rating}`}
                    accessibilityState={{ selected: isSelected }}
                    onPress={() => handleToggleStressBefore(rating)}
                    className={`h-8 w-8 items-center justify-center rounded-full border active:opacity-80 ${
                      isSelected
                        ? "border-brand-primary bg-brand-soft"
                        : "border-border-subtle bg-canvas"
                    }`}
                  >
                    <Text
                      className={`font-sans-medium text-xs ${
                        isSelected ? "text-brand-primary" : "text-secondary"
                      }`}
                      style={{ fontVariant: ["tabular-nums"] }}
                    >
                      {rating}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

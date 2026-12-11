import { useFocusEffect, useRouter } from "expo-router";
import {
  Check,
  Clock,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Wind,
} from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useColorScheme } from "@/components/useColorScheme";
import { getThemePalette } from "@/constants/theme";
import {
  getActiveUserPlan,
  getDatabase,
  getUserProfile,
  type AppDatabase,
  type PlanSession,
  type UserPlanRecord,
  type UserProfileRecord,
} from "@/db";
import {
  buildPlanSessionDefinition,
  formatOnboardingGoalTitle,
  formatPlanDayLabel,
  getPlanProgressSummary,
  getProgressedSessionMetrics,
  getSessionLogs,
  loadAllProgressionsForPlan,
  setPendingPlayerSession,
  type PlanProgressSummary,
  type ProgressionEntryLike,
  type SessionDefinition,
} from "@/engine";
import {
  generateAndSavePlan,
  type PlanApiOptions,
} from "@/services/planApi";

export interface PlanScreenProps {
  /** Optionale Drizzle-DB-Instanz (Standard: lokale Expo-SQLite-Instanz). */
  db?: AppDatabase;
  /** Optionale API-Optionen für „Plan neu generieren“ (z. B. für Tests). */
  planApiOptions?: PlanApiOptions;
  /** Optionaler Callback beim Starten einer Plan-Session. */
  onStartPlanSession?: (session: SessionDefinition) => void;
  /** Optionaler Callback zum Öffnen des Onboardings. */
  onOpenOnboarding?: () => void;
}

interface PlanScreenDbState {
  activePlan: UserPlanRecord | null;
  progressSummary: PlanProgressSummary | null;
  progressions: ProgressionEntryLike[];
  userProfile: UserProfileRecord | null;
}

function readPlanScreenDbState(injectedDb?: AppDatabase): PlanScreenDbState {
  try {
    const db = injectedDb ?? getDatabase();
    const activePlan = getActiveUserPlan(db);
    const userProfile = getUserProfile(db);
    const progressions = loadAllProgressionsForPlan(db);

    if (!activePlan) {
      return {
        activePlan: null,
        progressSummary: null,
        progressions,
        userProfile,
      };
    }

    const logs = getSessionLogs(db);
    const progressSummary = getPlanProgressSummary(activePlan, logs);

    return {
      activePlan,
      progressSummary,
      progressions,
      userProfile,
    };
  } catch {
    return {
      activePlan: null,
      progressSummary: null,
      progressions: [],
      userProfile: null,
    };
  }
}

export default function PlanScreen({
  db: injectedDb,
  planApiOptions,
  onStartPlanSession,
  onOpenOnboarding,
}: PlanScreenProps = {}) {
  const colorScheme = useColorScheme();
  const palette = getThemePalette(colorScheme);
  const router = typeof useRouter === "function" ? useRouter() : null;

  const [dbState, setDbState] = useState<PlanScreenDbState>(() =>
    readPlanScreenDbState(injectedDb)
  );
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const refreshFromDb = useCallback(() => {
    setDbState(readPlanScreenDbState(injectedDb));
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

  const handleOpenOnboarding = () => {
    if (onOpenOnboarding) {
      onOpenOnboarding();
      return;
    }
    router?.push("/onboarding");
  };

  const handleRegeneratePlan = async () => {
    if (isRegenerating) {
      return;
    }

    setActionError(null);

    try {
      const db = injectedDb ?? getDatabase();
      const profile = dbState.userProfile ?? getUserProfile(db);
      if (!profile) {
        handleOpenOnboarding();
        return;
      }

      setIsRegenerating(true);
      await generateAndSavePlan(db, profile, planApiOptions);
      refreshFromDb();
    } catch {
      setActionError(
        "Plan konnte nicht neu erstellt werden. Bitte prüfe dein Profil und versuche es erneut."
      );
    } finally {
      setIsRegenerating(false);
    }
  };

  const handleStartSession = (weekNumber: number, session: PlanSession) => {
    if (!dbState.activePlan) {
      return;
    }

    try {
      const db = injectedDb ?? getDatabase();
      const definition = buildPlanSessionDefinition(
        db,
        dbState.activePlan,
        weekNumber,
        session
      );
      if (!definition) {
        return;
      }

      if (onStartPlanSession) {
        onStartPlanSession(definition);
        return;
      }

      setPendingPlayerSession(definition);
      router?.push("/player");
    } catch {
      setActionError("Einheit konnte nicht geladen werden.");
    }
  };

  const { activePlan, progressSummary, progressions, userProfile } = dbState;

  return (
    <SafeAreaView className="flex-1 bg-canvas" edges={["top"]}>
      <ScrollView
        className="flex-1 bg-canvas"
        contentContainerClassName="px-6 pt-6 pb-12"
        showsVerticalScrollIndicator={false}
      >
        <Text
          className="font-sans-medium text-sm text-secondary"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {activePlan
            ? `Woche ${activePlan.current_week} von ${activePlan.total_weeks} · Mehrwochen-Progression`
            : "Mehrwochen-Progression"}
        </Text>
        <Text className="mt-1.5 font-serif-semibold text-3xl text-primary">
          Plan
        </Text>

        {!activePlan || !progressSummary ? (
          <View
            testID="plan-empty-state"
            className="mt-8 rounded-3xl border border-border-subtle bg-surface p-6"
          >
            <Text className="font-serif-medium text-xl text-primary">
              Dein persönlicher Wochenplan
            </Text>
            <Text className="mt-2 font-sans text-sm leading-6 text-secondary">
              {userProfile
                ? "Dein Trainingsprofil ist gespeichert. Erstelle jetzt deinen 4-Wochen-Plan mit schrittweiser Steigerung von Dauer und Atemrhythmus."
                : "Richte in 5 kurzen Fragen dein Trainingsprofil ein, um deinen strukturierten 4-Wochen-Plan mit sicherer Progression zu erstellen."}
            </Text>

            {actionError ? (
              <Text className="mt-3 font-sans text-xs text-status-warning">
                {actionError}
              </Text>
            ) : null}

            {userProfile ? (
              <Pressable
                testID="plan-create-from-profile-button"
                accessibilityRole="button"
                accessibilityLabel="Plan jetzt erstellen"
                disabled={isRegenerating}
                onPress={() => {
                  void handleRegeneratePlan();
                }}
                className={`mt-6 flex-row items-center justify-center rounded-2xl bg-brand-primary px-5 py-4 active:opacity-90 ${
                  isRegenerating ? "opacity-60" : ""
                }`}
              >
                {isRegenerating ? (
                  <ActivityIndicator
                    size="small"
                    color={palette.bgCanvas}
                    style={{ marginRight: 10 }}
                  />
                ) : (
                  <RefreshCw
                    color={palette.bgCanvas}
                    size={18}
                    strokeWidth={1.5}
                    style={{ marginRight: 10 }}
                  />
                )}
                <Text className="font-sans-semibold text-base text-bg-canvas">
                  {isRegenerating
                    ? "Wochenplan wird erstellt …"
                    : "Plan jetzt erstellen"}
                </Text>
              </Pressable>
            ) : (
              <Pressable
                testID="plan-open-onboarding-button"
                accessibilityRole="button"
                accessibilityLabel="Persönlichen Plan einrichten"
                onPress={handleOpenOnboarding}
                className="mt-6 flex-row items-center justify-center rounded-2xl bg-brand-primary px-5 py-4 active:opacity-90"
              >
                <SlidersHorizontal
                  color={palette.bgCanvas}
                  size={18}
                  strokeWidth={1.5}
                  style={{ marginRight: 10 }}
                />
                <Text className="font-sans-semibold text-base text-bg-canvas">
                  Persönlichen Plan einrichten
                </Text>
              </Pressable>
            )}
          </View>
        ) : (
          <View className="mt-6 gap-4">
            {/* Sachliche Plan-Zusammenfassung + „Plan neu generieren“ */}
            <View
              testID="plan-overview-card"
              className="rounded-3xl border border-border-subtle bg-surface p-5"
            >
              <View className="flex-row items-center justify-between">
                <View className="rounded-full bg-brand-soft px-3.5 py-1.5">
                  <Text
                    testID="plan-current-week-pill"
                    className="font-sans-medium text-xs text-brand-primary"
                    style={{ fontVariant: ["tabular-nums"] }}
                  >
                    Aktuelle Stufe · Woche {activePlan.current_week} von{" "}
                    {activePlan.total_weeks}
                  </Text>
                </View>

                <Text
                  testID="plan-total-progress"
                  className="font-sans-medium text-xs text-secondary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {progressSummary.totalCompletedSessions}/
                  {progressSummary.totalPlannedSessions} Einheiten
                </Text>
              </View>

              <Text className="mt-4 font-serif-medium text-lg text-primary">
                {activePlan.plan.profile_summary.goals
                  .map((goal) => formatOnboardingGoalTitle(goal))
                  .join(" · ")}
              </Text>

              <Text
                className="mt-1.5 font-sans text-xs leading-5 text-secondary"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                Richtwert: {activePlan.plan.profile_summary.session_minutes}{" "}
                Min. pro Einheit · Automatische Steigerung nach{" "}
                {progressSummary.currentWeekSummary.targetCount} absolvierten
                Einheiten pro Woche.
              </Text>

              {actionError ? (
                <Text
                  testID="plan-action-error"
                  className="mt-3 font-sans text-xs text-status-warning"
                >
                  {actionError}
                </Text>
              ) : null}

              <Pressable
                testID="plan-regenerate-button"
                accessibilityRole="button"
                accessibilityLabel="Plan neu generieren"
                disabled={isRegenerating}
                onPress={() => {
                  void handleRegeneratePlan();
                }}
                className={`mt-4 flex-row items-center justify-center rounded-2xl border border-border-subtle bg-canvas px-4 py-3 active:opacity-85 ${
                  isRegenerating ? "opacity-60" : ""
                }`}
              >
                {isRegenerating ? (
                  <ActivityIndicator
                    size="small"
                    color={palette.brandPrimary}
                    style={{ marginRight: 8 }}
                  />
                ) : (
                  <RefreshCw
                    color={palette.brandPrimary}
                    size={16}
                    strokeWidth={1.5}
                    style={{ marginRight: 8 }}
                  />
                )}
                <Text className="font-sans-semibold text-sm text-primary">
                  {isRegenerating
                    ? "Plan wird neu generiert …"
                    : "Plan neu generieren"}
                </Text>
              </Pressable>
            </View>

            {/* Ruhige vertikale Wochenliste (DESIGN_SYSTEM.md Abschnitt 3F) */}
            {progressSummary.weeks.map((weekSummary) => {
              const { week, status, completedSessionIds, targetCount } =
                weekSummary;
              const isCurrent = status === "current";
              const isCompleted = status === "completed";
              const completedSet = new Set(completedSessionIds);
              const displayCompletedCount = Math.min(
                targetCount,
                weekSummary.completedLogCount
              );

              return (
                <View
                  key={week.week_number}
                  testID={`plan-week-card-${week.week_number}`}
                  className={`rounded-3xl border p-5 ${
                    isCurrent
                      ? "border-brand-primary bg-surface"
                      : "border-border-subtle bg-surface"
                  }`}
                >
                  {/* Wochen-Header */}
                  <View className="flex-row items-center justify-between gap-2">
                    <View className="flex-row items-center gap-2.5 flex-1">
                      <Text
                        className="font-serif-semibold text-xl text-primary"
                        style={{ fontVariant: ["tabular-nums"] }}
                      >
                        Woche {week.week_number}
                      </Text>

                      {isCurrent ? (
                        <View
                          testID={`plan-week-current-badge-${week.week_number}`}
                          className="rounded-full bg-brand-soft px-3 py-1"
                        >
                          <Text className="font-sans-medium text-xs text-brand-primary">
                            Aktuelle Woche
                          </Text>
                        </View>
                      ) : isCompleted ? (
                        <View
                          testID={`plan-week-completed-badge-${week.week_number}`}
                          className="flex-row items-center rounded-full bg-brand-soft px-3 py-1"
                        >
                          <Check
                            color={palette.brandPrimary}
                            size={12}
                            strokeWidth={1.5}
                            style={{ marginRight: 4 }}
                          />
                          <Text className="font-sans-medium text-xs text-brand-primary">
                            Abgeschlossen
                          </Text>
                        </View>
                      ) : (
                        <View className="rounded-full border border-border-subtle bg-canvas px-3 py-1">
                          <Text className="font-sans text-xs text-secondary">
                            Geplant
                          </Text>
                        </View>
                      )}
                    </View>

                    <Text
                      testID={`plan-week-progress-${week.week_number}`}
                      className="font-sans-medium text-xs text-secondary"
                      style={{ fontVariant: ["tabular-nums"] }}
                    >
                      {displayCompletedCount}/{targetCount} absolviert
                    </Text>
                  </View>

                  <Text className="mt-3 font-sans-medium text-sm leading-5 text-primary">
                    {week.week_focus}
                  </Text>
                  <Text className="mt-1 font-sans text-xs leading-5 text-secondary">
                    {week.progression_note}
                  </Text>

                  {/* Geplante Einheiten dieser Woche */}
                  <View className="mt-4 gap-2.5">
                    {week.sessions.map((session) => {
                      const sessionDone = completedSet.has(session.session_id);
                      const metrics = getProgressedSessionMetrics(
                        session.blocks,
                        progressions,
                        week.week_number
                      );

                      return (
                        <Pressable
                          key={session.session_id}
                          testID={`plan-session-${session.session_id}`}
                          accessibilityRole="button"
                          accessibilityLabel={`${formatPlanDayLabel(session.day_of_week)}: ${session.title}`}
                          onPress={() =>
                            handleStartSession(week.week_number, session)
                          }
                          className={`rounded-2xl border p-4 active:opacity-85 ${
                            isCurrent && !sessionDone
                              ? "border-brand-primary bg-brand-soft"
                              : "border-border-subtle bg-canvas"
                          }`}
                        >
                          <View className="flex-row items-center justify-between gap-3">
                            <View className="flex-1">
                              <Text className="font-sans-medium text-xs text-secondary">
                                {formatPlanDayLabel(session.day_of_week)}
                                {sessionDone ? " · Absolviert" : ""}
                              </Text>
                              <Text className="mt-0.5 font-sans-semibold text-sm text-primary">
                                {session.title}
                              </Text>

                              <View className="mt-2 flex-row flex-wrap items-center gap-3">
                                <View className="flex-row items-center">
                                  <Clock
                                    color={palette.textSecondary}
                                    size={13}
                                    strokeWidth={1.5}
                                    style={{ marginRight: 4 }}
                                  />
                                  <Text
                                    testID={`plan-session-duration-${session.session_id}`}
                                    className="font-sans-medium text-xs text-secondary"
                                    style={{ fontVariant: ["tabular-nums"] }}
                                  >
                                    {metrics.durationMinutes} Min.
                                  </Text>
                                </View>

                                {metrics.primaryBreathRatio ? (
                                  <View className="flex-row items-center">
                                    <Wind
                                      color={palette.brandPrimary}
                                      size={13}
                                      strokeWidth={1.5}
                                      style={{ marginRight: 4 }}
                                    />
                                    <Text
                                      testID={`plan-session-ratio-${session.session_id}`}
                                      className="font-sans-medium text-xs text-brand-primary"
                                      style={{ fontVariant: ["tabular-nums"] }}
                                    >
                                      {metrics.primaryBreathRatio}
                                    </Text>
                                  </View>
                                ) : null}
                              </View>
                            </View>

                            <View
                              className={`h-9 w-9 items-center justify-center rounded-full ${
                                sessionDone
                                  ? "bg-brand-soft"
                                  : isCurrent
                                    ? "bg-brand-primary"
                                    : "border border-border-subtle bg-surface"
                              }`}
                            >
                              {sessionDone ? (
                                <Check
                                  color={palette.brandPrimary}
                                  size={16}
                                  strokeWidth={1.5}
                                />
                              ) : (
                                <Play
                                  color={
                                    isCurrent
                                      ? palette.bgCanvas
                                      : palette.textSecondary
                                  }
                                  size={15}
                                  strokeWidth={1.5}
                                  style={{ marginLeft: 1 }}
                                />
                              )}
                            </View>
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

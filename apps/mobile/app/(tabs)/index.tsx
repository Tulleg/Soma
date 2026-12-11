import { useFocusEffect, useRouter } from "expo-router";
import {
  ChevronRight,
  Compass,
  Play,
  SlidersHorizontal,
  Wind,
} from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useColorScheme } from "@/components/useColorScheme";
import { getThemePalette } from "@/constants/theme";
import {
  getDatabase,
  getUserProfile,
  type AppDatabase,
  type UserProfileRecord,
} from "@/db";
import {
  buildStarterSessionFromDb,
  formatDurationMMSS,
  getActiveSessionState,
  getSessionDurationMinutes,
  resolveSessionById,
  setPendingPlayerSession,
  type ActiveSessionStateRecord,
  type SessionDefinition,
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
  userProfile: UserProfileRecord | null;
}

function readHeuteDbState(injectedDb?: AppDatabase): HeuteDbState {
  try {
    const db = injectedDb ?? getDatabase();
    const persistedSession = getActiveSessionState(db);
    const starterSession = buildStarterSessionFromDb(db);
    const userProfile = getUserProfile(db);
    return { persistedSession, starterSession, userProfile };
  } catch {
    return { persistedSession: null, starterSession: null, userProfile: null };
  }
}

export default function HeuteScreen({
  planWeek = 1,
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

  const resolvedPlanFocus =
    planFocus ??
    dbState.starterSession?.title ??
    "Grundlagen Atmung & Mobilität";

  const resolvedSessionMinutes =
    sessionMinutes ??
    (dbState.starterSession
      ? getSessionDurationMinutes(dbState.starterSession)
      : 15);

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

      const starter =
        dbState.starterSession ?? buildStarterSessionFromDb(db);
      if (starter) {
        setPendingPlayerSession(starter);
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
          <Text className="font-sans-medium text-sm tracking-wide text-secondary">
            Woche {planWeek} · {resolvedPlanFocus}
          </Text>
          <Text className="mt-1.5 font-serif-semibold text-3xl text-primary">
            Heute
          </Text>
        </View>

        {/* Hero-Fokus-Karte */}
        <View className="rounded-3xl border border-border-subtle bg-surface p-6">
          <View className="self-start rounded-full bg-brand-soft px-3.5 py-1.5">
            <Text className="font-sans-medium text-xs text-brand-primary">
              Tagesfokus · Woche {planWeek}
            </Text>
          </View>

          <Text
            className="mt-4 font-serif-semibold text-2xl leading-8 text-primary"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            Deine heutige Einheit · {resolvedSessionMinutes} Min.
          </Text>

          <Text className="mt-2 font-sans text-sm leading-6 text-secondary">
            Geführte Atemregulation, ruhige Gelenkmobilisation und bewusste
            Entspannung — vollständig offline verfügbar.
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
      </ScrollView>
    </SafeAreaView>
  );
}

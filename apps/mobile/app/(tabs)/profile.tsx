import { useFocusEffect, useRouter } from "expo-router";
import { SlidersHorizontal } from "lucide-react-native";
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
  MANDATORY_HEALTH_DISCLAIMER,
  formatDurationSummary,
  formatOnboardingContraindicationLabel,
  formatOnboardingGoalTitle,
  formatSessionLogDate,
  formatSessionModeLabel,
  formatStressSummary,
  formatUserLevelLabel,
  getSessionLogs,
  type SessionLogRecord,
} from "@/engine";

const RECENT_SESSIONS_LIMIT = 5;

export interface ProfileScreenProps {
  /** Optionale Drizzle-DB-Instanz (Standard: lokale Expo-SQLite-Instanz). */
  db?: AppDatabase;
  /** Optionaler Callback für das Öffnen des Onboardings (Standard: router.push("/onboarding")). */
  onOpenOnboarding?: () => void;
}

interface ProfileDbState {
  profile: UserProfileRecord | null;
  recentLogs: SessionLogRecord[];
}

function readProfileStateFromDb(injectedDb?: AppDatabase): ProfileDbState {
  try {
    const db = injectedDb ?? getDatabase();
    return {
      profile: getUserProfile(db),
      recentLogs: getSessionLogs(db, RECENT_SESSIONS_LIMIT),
    };
  } catch {
    return {
      profile: null,
      recentLogs: [],
    };
  }
}

export default function ProfileScreen({
  db: injectedDb,
  onOpenOnboarding,
}: ProfileScreenProps = {}) {
  const colorScheme = useColorScheme();
  const palette = getThemePalette(colorScheme);
  const router = typeof useRouter === "function" ? useRouter() : null;

  const [dbState, setDbState] = useState<ProfileDbState>(() =>
    readProfileStateFromDb(injectedDb)
  );
  const { profile, recentLogs } = dbState;

  const refreshProfile = useCallback(() => {
    setDbState(readProfileStateFromDb(injectedDb));
  }, [injectedDb]);

  useEffect(() => {
    refreshProfile();
  }, [refreshProfile]);

  const onFocusRefresh = useCallback(() => {
    refreshProfile();
  }, [refreshProfile]);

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

  return (
    <SafeAreaView className="flex-1 bg-canvas" edges={["top"]}>
      <ScrollView
        className="flex-1 bg-canvas"
        contentContainerClassName="px-6 pt-6 pb-12"
        showsVerticalScrollIndicator={false}
      >
        <Text className="font-sans-medium text-sm text-secondary">
          Einstellungen &amp; Hinweise
        </Text>
        <Text className="mt-1.5 font-serif-semibold text-3xl text-primary">
          Profil
        </Text>

        {/* Trainingsprofil-Karte */}
        <View
          testID="profile-summary-card"
          className="mt-8 rounded-3xl border border-border-subtle bg-surface p-6"
        >
          <Text className="font-serif-medium text-xl text-primary">
            Dein Trainingsprofil
          </Text>

          {profile ? (
            <View className="mt-4 gap-4">
              {/* Ziele */}
              <View>
                <Text className="font-sans-semibold text-xs uppercase tracking-wider text-secondary">
                  Hauptziele
                </Text>
                <View className="mt-2 flex-row flex-wrap gap-2">
                  {profile.goals.map((goal) => (
                    <View
                      key={goal}
                      className="rounded-2xl bg-brand-soft px-3.5 py-1.5"
                    >
                      <Text className="font-sans-medium text-xs text-brand-primary">
                        {formatOnboardingGoalTitle(goal)}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>

              <View className="h-px bg-border-subtle" />

              {/* Zeitbudget & Level */}
              <View className="flex-row gap-4">
                <View className="flex-1">
                  <Text className="font-sans-semibold text-xs uppercase tracking-wider text-secondary">
                    Zeitbudget
                  </Text>
                  <Text
                    testID="profile-session-minutes"
                    className="mt-1.5 font-sans-semibold text-base text-primary"
                    style={{ fontVariant: ["tabular-nums"] }}
                  >
                    {profile.session_minutes} Min. / Einheit
                  </Text>
                </View>

                <View className="flex-1">
                  <Text className="font-sans-semibold text-xs uppercase tracking-wider text-secondary">
                    Erfahrungslevel
                  </Text>
                  <Text
                    testID="profile-level"
                    className="mt-1.5 font-sans-semibold text-base text-primary"
                    style={{ fontVariant: ["tabular-nums"] }}
                  >
                    {formatUserLevelLabel(profile.level)} (Level {profile.level})
                  </Text>
                </View>
              </View>

              <View className="h-px bg-border-subtle" />

              {/* Kontraindikationen */}
              <View>
                <Text className="font-sans-semibold text-xs uppercase tracking-wider text-secondary">
                  Körperliche Einschränkungen
                </Text>
                {profile.contraindications.length === 0 ? (
                  <Text
                    testID="profile-contraindications-none"
                    className="mt-1.5 font-sans text-sm text-secondary"
                  >
                    Keine angegeben
                  </Text>
                ) : (
                  <View className="mt-2 flex-row flex-wrap gap-2">
                    {profile.contraindications.map((slug) => (
                      <View
                        key={slug}
                        className="rounded-2xl border border-border-subtle bg-canvas px-3 py-1.5"
                      >
                        <Text className="font-sans-medium text-xs text-primary">
                          {formatOnboardingContraindicationLabel(slug)}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            </View>
          ) : (
            <Text className="mt-2 font-sans text-sm leading-6 text-secondary">
              Noch kein persönliches Profil eingerichtet. Beantworte 5 kurze
              Fragen zu Zielen, Zeitbudget und körperlichen Einschränkungen.
            </Text>
          )}

          <Pressable
            testID="profile-open-onboarding-button"
            accessibilityRole="button"
            accessibilityLabel="Onboarding / Ziele neu einstellen"
            onPress={handleOpenOnboarding}
            className="mt-6 flex-row items-center justify-center rounded-2xl border border-brand-primary bg-brand-soft px-5 py-3.5 active:opacity-85"
          >
            <SlidersHorizontal
              color={palette.brandPrimary}
              size={18}
              strokeWidth={1.5}
              style={{ marginRight: 10 }}
            />
            <Text className="font-sans-semibold text-sm text-brand-primary">
              Onboarding / Ziele neu einstellen
            </Text>
          </Pressable>
        </View>

        {/* Ruhige Liste der letzten 5 absolvierten Einheiten (P4.3 — keine Graphen/Streaks) */}
        <View
          testID="profile-recent-sessions-card"
          className="mt-4 rounded-3xl border border-border-subtle bg-surface p-6"
        >
          <Text className="font-serif-medium text-xl text-primary">
            Letzte Einheiten
          </Text>

          {recentLogs.length === 0 ? (
            <Text
              testID="profile-recent-sessions-empty"
              className="mt-2 font-sans text-sm leading-6 text-secondary"
            >
              Noch keine abgeschlossenen Einheiten protokolliert.
            </Text>
          ) : (
            <View className="mt-4">
              {recentLogs.map((log, index) => {
                const stressSummary = formatStressSummary(
                  log.stress_before,
                  log.stress_after
                );
                const stressImproved =
                  log.stress_before !== null &&
                  log.stress_after !== null &&
                  log.stress_after < log.stress_before;

                return (
                  <View key={log.log_id} testID={`profile-session-log-${index}`}>
                    {index > 0 ? (
                      <View className="my-3.5 h-px bg-border-subtle" />
                    ) : null}

                    <View className="flex-row items-center justify-between gap-3">
                      <View className="flex-1">
                        <Text className="font-sans-semibold text-sm text-primary">
                          {formatSessionModeLabel(log.mode)}
                        </Text>
                        <Text
                          className="mt-0.5 font-sans text-xs text-secondary"
                          style={{ fontVariant: ["tabular-nums"] }}
                        >
                          {formatSessionLogDate(log.completed_at)}
                        </Text>
                      </View>

                      <Text
                        testID={`profile-session-duration-${index}`}
                        className="font-sans-semibold text-sm text-primary"
                        style={{ fontVariant: ["tabular-nums"] }}
                      >
                        {formatDurationSummary(log.actual_duration_seconds)}
                      </Text>
                    </View>

                    {stressSummary ? (
                      <Text
                        testID={`profile-session-stress-${index}`}
                        className={`mt-1.5 font-sans-medium text-xs ${
                          stressImproved
                            ? "text-brand-primary"
                            : "text-secondary"
                        }`}
                        style={{ fontVariant: ["tabular-nums"] }}
                      >
                        {stressSummary}
                      </Text>
                    ) : null}

                    {log.hrv_note ? (
                      <Text
                        testID={`profile-session-hrv-${index}`}
                        className="mt-1 font-sans text-xs leading-5 text-secondary"
                      >
                        {log.hrv_note}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}
        </View>

        <View className="mt-4 rounded-3xl border border-border-subtle bg-surface p-6">
          <Text className="font-serif-medium text-xl text-primary">
            Offline-Datenbank aktiv
          </Text>
          <Text className="mt-2 font-sans text-sm leading-6 text-secondary">
            Alle Übungen, Atemrhythmen, dein Profil und eigene Timer-Presets
            werden lokal auf deinem Gerät gespeichert.
          </Text>
        </View>

        <View className="mt-4 rounded-3xl border border-border-subtle bg-surface p-5">
          <Text className="font-sans-semibold text-xs uppercase tracking-wider text-secondary">
            Hinweis
          </Text>
          <Text className="mt-2 font-sans text-xs leading-5 text-secondary">
            {MANDATORY_HEALTH_DISCLAIMER}
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

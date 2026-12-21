import {
  activateKeepAwakeAsync,
  deactivateKeepAwake,
} from "expo-keep-awake";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  Bell,
  Check,
  Pause,
  Play,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { getExerciseAnimationAsset } from "@/assets/animations/animationManifest";
import {
  AUDIO_MODE_LABELS,
  normalizeAudioMode,
  type AudioEngine,
  type AudioMode,
} from "@/audio";
import { BreathCircle } from "@/components/BreathCircle";
import { ExerciseAnimation } from "@/components/ExerciseAnimation";
import { useColorScheme } from "@/components/useColorScheme";
import { getThemePalette } from "@/constants/theme";
import { getDatabase, getExerciseById, type AppDatabase } from "@/db";
import type { ExerciseCategory, SessionMode } from "@/db/validation";
import {
  STRESS_RATING_VALUES,
  buildStarterSessionFromDb,
  formatDurationMMSS,
  formatDurationSummary,
  getActiveSessionState,
  getPendingPlayerSession,
  resolveSessionById,
  setPendingPlayerSession,
  updateSessionLogFeedback,
  type BreathPhase,
  type SessionDefinition,
  type StressRating,
} from "@/engine";
import { useSessionPlayer } from "@/hooks/useSessionPlayer";

export const PLAYER_KEEP_AWAKE_TAG = "yoga_session_player";

export interface PlayerScreenProps {
  /** Optionale SessionDefinition (z. B. für isolierte Tests oder Vorschau). */
  initialSession?: SessionDefinition;
  /** Wenn true, wird eine passende pausierte Session wiederhergestellt statt neu gestartet. */
  initialResume?: boolean;
  /** Optionale Drizzle-DB-Instanz (Standard: lokale Expo-SQLite-Instanz). */
  db?: AppDatabase;
  /** Optionale Zeitquelle in ms (Standard: Date.now). */
  now?: () => number;
  /** Optionales Tick-Intervall in ms (Standard: 250). */
  tickIntervalMs?: number;
  /** Optionale Audio-Engine-Instanz (z. B. für isolierte Tests). */
  audioEngine?: AudioEngine;
  /** Initialer Audio-Modus (überschreibt Route-/Session-Voreinstellung). */
  initialAudioMode?: AudioMode;
  /** Optionaler Exit-Callback (Standard: router.replace("/(tabs)")). */
  onExit?: () => void;
}

function isValidSessionMode(value: unknown): value is SessionMode {
  return (
    value === "plan" || value === "single_exercise" || value === "free_timer"
  );
}

/**
 * Liefert den ruhigen, anatomischen Phasen-Hinweis für Beckenboden-/Bandha-Übungen
 * direkt unter dem Atem-Kreis.
 */
export function getBandhaPhaseHint(
  phase: BreathPhase,
  exerciseId?: string | null
): string {
  const isReverseKegel =
    typeof exerciseId === "string" && exerciseId.includes("reverse_kegel");

  if (phase === "inhale") {
    return "Lösen / Weiten";
  }
  if (phase === "hold_in") {
    return isReverseKegel ? "Weite druckfrei halten" : "Weite ruhig halten";
  }
  if (phase === "exhale") {
    return isReverseKegel ? "Passiv zurückfedern" : "Sanft anziehen";
  }
  return isReverseKegel
    ? "Beckenraum entspannt lassen"
    : "Kurz halten, ohne zu pressen";
}

export default function PlayerScreen({
  initialSession,
  initialResume,
  db: injectedDb,
  now,
  tickIntervalMs,
  audioEngine: injectedAudioEngine,
  initialAudioMode,
  onExit,
}: PlayerScreenProps = {}) {
  const colorScheme = useColorScheme();
  const palette = getThemePalette(colorScheme);
  const router = useRouter();
  const params = useLocalSearchParams<{
    resume?: string;
    sessionId?: string;
    mode?: string;
    audioMode?: string;
  }>();

  const resolvedDb = useMemo(() => injectedDb ?? getDatabase(), [injectedDb]);

  const resolvedInitialAudioMode = useMemo(
    () =>
      normalizeAudioMode(
        initialAudioMode ?? params.audioMode ?? initialSession?.audioMode,
        "voice_and_cues"
      ),
    [initialAudioMode, params.audioMode, initialSession?.audioMode]
  );

  const {
    state,
    currentBlock,
    breathPattern,
    breathPhase,
    lastCompletedLog,
    audioMode,
    setAudioMode,
    cycleAudioMode,
    loadSession,
    start,
    pause,
    resume,
    skipBlock,
    adjustDuration,
    abort,
    restoreSession,
  } = useSessionPlayer({
    db: resolvedDb,
    now,
    tickIntervalMs,
    audioEngine: injectedAudioEngine,
    initialAudioMode: resolvedInitialAudioMode,
  });

  const [showAbortConfirm, setShowAbortConfirm] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stressAfter, setStressAfter] = useState<StressRating | null>(null);
  const [hrvNote, setHrvNote] = useState("");
  const [centerViewMode, setCenterViewMode] = useState<"breath" | "animation">(
    "breath"
  );
  const initializedRef = useRef(false);
  const keepAwakeActiveRef = useRef(false);

  // Session beim Öffnen des Screens deterministisch laden oder fortsetzen
  useEffect(() => {
    if (initializedRef.current) {
      return;
    }
    initializedRef.current = true;

    const shouldResume = initialResume ?? params.resume === "1";
    const pending = getPendingPlayerSession();
    setPendingPlayerSession(null);

    const persisted = getActiveSessionState(resolvedDb);

    let sessionToUse: SessionDefinition | null = initialSession ?? pending;

    if (!sessionToUse && shouldResume && persisted) {
      sessionToUse = resolveSessionById(
        resolvedDb,
        persisted.session_id,
        persisted.mode
      );
    }

    if (
      !sessionToUse &&
      typeof params.sessionId === "string" &&
      isValidSessionMode(params.mode)
    ) {
      sessionToUse = resolveSessionById(
        resolvedDb,
        params.sessionId,
        params.mode
      );
    }

    if (!sessionToUse) {
      sessionToUse = buildStarterSessionFromDb(resolvedDb);
    }

    if (!sessionToUse || sessionToUse.blocks.length === 0) {
      setLoadError("Keine Übungseinheit verfügbar.");
      return;
    }

    const sessionAudioMode = initialAudioMode
      ? initialAudioMode
      : params.audioMode || sessionToUse.audioMode
        ? normalizeAudioMode(params.audioMode ?? sessionToUse.audioMode)
        : null;
    if (sessionAudioMode) {
      setAudioMode(sessionAudioMode);
    }

    if (
      shouldResume &&
      persisted &&
      persisted.session_id === sessionToUse.sessionId
    ) {
      const didRestore = restoreSession(sessionToUse, persisted);
      if (didRestore) {
        return;
      }
    }

    loadSession(sessionToUse);
    start();
  }, [
    initialSession,
    initialResume,
    initialAudioMode,
    params.resume,
    params.sessionId,
    params.mode,
    params.audioMode,
    resolvedDb,
    setAudioMode,
    loadSession,
    start,
    restoreSession,
  ]);

  // Display wach halten (expo-keep-awake), solange status === "running"
  const isRunning = state.status === "running";
  useEffect(() => {
    if (isRunning) {
      keepAwakeActiveRef.current = true;
      void activateKeepAwakeAsync(PLAYER_KEEP_AWAKE_TAG).catch(() => {});
    } else if (keepAwakeActiveRef.current) {
      keepAwakeActiveRef.current = false;
      void deactivateKeepAwake(PLAYER_KEEP_AWAKE_TAG).catch(() => {});
    }
  }, [isRunning]);

  // Kategorie des aktiven Blocks auflösen (vor allen bedingten Returns wegen Hook-Reihenfolge)
  const currentBlockCategory = useMemo<ExerciseCategory | null>(() => {
    if (currentBlock?.category) {
      return currentBlock.category;
    }
    const exId = currentBlock?.exerciseId;
    if (!exId) {
      return null;
    }
    try {
      const record = getExerciseById(resolvedDb, exId);
      if (record) {
        return record.category;
      }
    } catch {
      // Ignorieren, falls DB in isoliertem Test nicht geseedet ist
    }
    return exId.startsWith("bandha_") ? "bandha" : null;
  }, [currentBlock?.category, currentBlock?.exerciseId, resolvedDb]);

  // Cleanup beim Verlassen des Screens
  useEffect(() => {
    return () => {
      if (keepAwakeActiveRef.current) {
        keepAwakeActiveRef.current = false;
        void deactivateKeepAwake(PLAYER_KEEP_AWAKE_TAG).catch(() => {});
      }
    };
  }, []);

  const handleExitToHeute = () => {
    if (onExit) {
      onExit();
      return;
    }
    router.replace("/(tabs)");
  };

  const handleSaveFeedbackAndExit = () => {
    if (lastCompletedLog) {
      const trimmedNote = hrvNote.trim();
      updateSessionLogFeedback(
        lastCompletedLog.log_id,
        {
          stressBefore: state.stressBefore,
          stressAfter,
          hrvNote: trimmedNote.length > 0 ? trimmedNote : null,
        },
        resolvedDb
      );
    }
    handleExitToHeute();
  };

  const handleToggleStressAfter = (rating: StressRating) => {
    setStressAfter((prev) => (prev === rating ? null : rating));
  };

  const handleConfirmAbort = () => {
    setShowAbortConfirm(false);
    setPendingPlayerSession(null);
    abort();
    handleExitToHeute();
  };

  const handleTogglePlayPause = () => {
    if (state.status === "running" || state.status === "transition") {
      pause();
    } else if (state.status === "paused") {
      resume();
    } else if (state.status === "idle") {
      start();
    }
  };

  // Fallback bei leerer Datenbank
  if (loadError) {
    return (
      <SafeAreaView className="flex-1 bg-canvas px-6 justify-center">
        <View className="rounded-3xl border border-border-subtle bg-surface p-6 items-center">
          <Text className="font-serif-semibold text-xl text-primary text-center">
            {loadError}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Zurück zu Heute"
            onPress={handleExitToHeute}
            className="mt-6 w-full items-center justify-center rounded-2xl bg-brand-primary px-5 py-4"
          >
            <Text className="font-sans-semibold text-base text-bg-canvas">
              Zurück zu Heute
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  // Ruhiger Abschluss-Zustand (completed) inkl. optionaler Biofeedback-Notiz (P4.3)
  if (state.status === "completed") {
    const blockCount = state.blocks.length;
    return (
      <SafeAreaView className="flex-1 bg-canvas" edges={["top", "bottom"]}>
        <ScrollView
          className="flex-1 bg-canvas"
          contentContainerClassName="flex-grow justify-between px-6 py-8"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View className="items-center">
            <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-soft">
              <Check color={palette.brandPrimary} size={30} strokeWidth={1.5} />
            </View>

            <Text className="mt-5 font-serif-semibold text-3xl text-primary text-center">
              Einheit abgeschlossen
            </Text>

            {state.title ? (
              <Text className="mt-2 font-sans-medium text-base text-secondary text-center">
                {state.title}
              </Text>
            ) : null}

            <View className="mt-6 w-full rounded-3xl border border-border-subtle bg-surface p-5">
              <View className="flex-row items-center justify-between">
                <Text className="font-sans text-sm text-secondary">
                  Absolvierte Dauer
                </Text>
                <Text
                  testID="completed-duration-summary"
                  className="font-sans-semibold text-base text-primary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {formatDurationSummary(state.actualDurationSeconds)} (
                  {formatDurationMMSS(state.actualDurationSeconds)})
                </Text>
              </View>

              <View className="my-3.5 h-px bg-border-subtle" />

              <View className="flex-row items-center justify-between">
                <Text className="font-sans text-sm text-secondary">
                  Übungsblöcke
                </Text>
                <Text
                  className="font-sans-semibold text-base text-primary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {blockCount} {blockCount === 1 ? "Block" : "Blöcke"}
                </Text>
              </View>
            </View>

            {/* Optionale Biofeedback- & HRV-Notiz-Karte (P4.3) */}
            <View
              testID="completed-biofeedback-card"
              className="mt-4 w-full rounded-3xl border border-border-subtle bg-surface p-5"
            >
              <View className="flex-row items-center justify-between">
                <Text className="font-serif-medium text-lg text-primary">
                  Biofeedback-Notiz
                </Text>
                <Text className="font-sans text-xs text-secondary">
                  Optional
                </Text>
              </View>

              {state.stressBefore !== null ? (
                <Text
                  testID="completed-stress-before-meta"
                  className="mt-1.5 font-sans text-xs text-secondary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  Stresslevel vor der Einheit: {state.stressBefore}/5
                </Text>
              ) : null}

              <Text className="mt-4 font-sans-medium text-xs text-secondary">
                Stresslevel danach (1 = ruhig · 5 = hoch)
              </Text>

              <View className="mt-2.5 flex-row gap-2">
                {STRESS_RATING_VALUES.map((rating) => {
                  const isSelected = stressAfter === rating;
                  return (
                    <Pressable
                      key={rating}
                      testID={`biofeedback-stress-after-${rating}`}
                      accessibilityRole="button"
                      accessibilityLabel={`Stresslevel danach ${rating}`}
                      accessibilityState={{ selected: isSelected }}
                      onPress={() => handleToggleStressAfter(rating)}
                      className={`flex-1 items-center justify-center rounded-2xl border py-2.5 active:opacity-80 ${
                        isSelected
                          ? "border-brand-primary bg-brand-soft"
                          : "border-border-subtle bg-canvas"
                      }`}
                    >
                      <Text
                        className={`font-sans-semibold text-sm ${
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

              <Text className="mt-4 font-sans-medium text-xs text-secondary">
                HRV- oder Sportuhr-Notiz (optional)
              </Text>
              <TextInput
                testID="biofeedback-hrv-note-input"
                accessibilityLabel="HRV- oder Sportuhr-Notiz"
                value={hrvNote}
                onChangeText={setHrvNote}
                placeholder="z. B. Garmin HRV 64 ms, Puls ruhig"
                placeholderTextColor={palette.textSecondary}
                maxLength={240}
                returnKeyType="done"
                className="mt-2 rounded-2xl border border-border-subtle bg-canvas px-4 py-3 font-sans text-sm text-primary"
              />
            </View>
          </View>

          <View className="mt-6">
            <Pressable
              testID="completed-save-button"
              accessibilityRole="button"
              accessibilityLabel="Speichern & fertig"
              onPress={handleSaveFeedbackAndExit}
              className="w-full items-center justify-center rounded-2xl bg-brand-primary px-6 py-4 active:opacity-90"
            >
              <Text className="font-sans-semibold text-base text-bg-canvas">
                Speichern &amp; fertig
              </Text>
            </Pressable>

            <Pressable
              testID="completed-skip-button"
              accessibilityRole="button"
              accessibilityLabel="Ohne Notiz beenden"
              onPress={handleExitToHeute}
              className="mt-3 w-full items-center justify-center rounded-2xl border border-border-subtle bg-surface px-6 py-3.5 active:opacity-80"
            >
              <Text className="font-sans-medium text-sm text-secondary">
                Ohne Notiz beenden
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  const totalBlocks = Math.max(1, state.blocks.length);
  const currentBlockNumber = Math.min(totalBlocks, state.currentBlockIndex + 1);
  const blockProgress =
    state.currentBlockDurationSeconds > 0
      ? Math.min(
          1,
          Math.max(
            0,
            state.blockElapsedSeconds / state.currentBlockDurationSeconds
          )
        )
      : 0;
  const sessionProgressPercent = Math.min(
    100,
    Math.round(
      ((state.currentBlockIndex +
        (state.status === "transition" ? 0 : blockProgress)) /
        totalBlocks) *
        100
    )
  );

  const visibleCues = (currentBlock?.anatomicalCues ?? []).slice(0, 2);
  const isPlaying =
    state.status === "running" || state.status === "transition";
  const canAdjustDuration =
    state.status === "running" || state.status === "paused";
  const audioModeLabel = AUDIO_MODE_LABELS[audioMode];

  const activeAnimationKey =
    currentBlock?.animationAssetKey ?? currentBlock?.exerciseId ?? null;
  const hasBlockAnimation =
    getExerciseAnimationAsset(activeAnimationKey) !== null;
  const effectiveCenterView: "breath" | "animation" =
    hasBlockAnimation && state.status !== "transition"
      ? centerViewMode
      : "breath";

  return (
    <SafeAreaView className="flex-1 bg-canvas" edges={["top", "bottom"]}>
      <View className="flex-1 justify-between px-6 pt-4 pb-6">
        {/* Oben: Fortschrittsbalken, Audio-Umschalter, Übungsname in Serifenschrift (Lora) & dezenter Abbrechen-Button */}
        <View>
          <View className="flex-row items-center justify-between">
            <View className="flex-1 mr-3">
              <View className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
                <View
                  testID="session-progress-bar"
                  className="h-full rounded-full bg-brand-primary"
                  style={{ width: `${sessionProgressPercent}%` }}
                />
              </View>
              <Text
                testID="player-block-counter"
                className="mt-2 font-sans-medium text-xs text-secondary"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                Block {currentBlockNumber} von {totalBlocks}
                {state.status === "transition" ? " · Nächste Übung" : ""}
              </Text>
            </View>

            <View className="flex-row items-center gap-2">
              <Pressable
                testID="player-audio-mode-toggle"
                accessibilityRole="button"
                accessibilityLabel={`Audio-Modus: ${audioModeLabel}`}
                onPress={cycleAudioMode}
                className={`h-11 flex-row items-center justify-center rounded-full border border-border-subtle px-3.5 active:opacity-80 ${
                  audioMode === "silent" ? "bg-surface" : "bg-brand-soft"
                }`}
              >
                {audioMode === "voice_and_cues" ? (
                  <Volume2
                    color={palette.brandPrimary}
                    size={17}
                    strokeWidth={1.5}
                  />
                ) : audioMode === "cues_only" ? (
                  <Bell
                    color={palette.brandPrimary}
                    size={17}
                    strokeWidth={1.5}
                  />
                ) : (
                  <VolumeX
                    color={palette.textSecondary}
                    size={17}
                    strokeWidth={1.5}
                  />
                )}
                <Text
                  testID="player-audio-mode-label"
                  className={`ml-1.5 font-sans-medium text-xs ${
                    audioMode === "silent"
                      ? "text-secondary"
                      : "text-brand-primary"
                  }`}
                >
                  {audioModeLabel}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Einheit abbrechen"
                onPress={() => setShowAbortConfirm(true)}
                className="h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-surface active:opacity-80"
              >
                <X color={palette.textSecondary} size={20} strokeWidth={1.5} />
              </Pressable>
            </View>
          </View>

          <View className="mt-4">
            <Text
              testID="player-exercise-title"
              className="font-serif-semibold text-2xl leading-8 text-primary"
            >
              {currentBlock?.nameDe ?? state.title ?? "Übung"}
            </Text>
            {currentBlock?.nameSanskrit ? (
              <Text className="mt-1 font-sans text-xs text-secondary">
                {currentBlock.nameSanskrit}
              </Text>
            ) : null}
          </View>

          {/* Sicherheitsabfrage beim Abbrechen in status-warning */}
          {showAbortConfirm ? (
            <View
              testID="abort-confirmation-card"
              className="mt-4 rounded-3xl border border-status-warning bg-surface p-5"
            >
              <Text className="font-sans-semibold text-base text-status-warning">
                Einheit wirklich abbrechen?
              </Text>
              <Text className="mt-1 font-sans text-sm leading-5 text-secondary">
                Der aktuelle Fortschritt wird verworfen und nicht als
                abgeschlossene Einheit gespeichert.
              </Text>
              <View className="mt-4 flex-row gap-3">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Weitermachen"
                  onPress={() => setShowAbortConfirm(false)}
                  className="flex-1 items-center justify-center rounded-2xl border border-border-subtle bg-canvas py-3"
                >
                  <Text className="font-sans-medium text-sm text-primary">
                    Weitermachen
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Ja, abbrechen"
                  onPress={handleConfirmAbort}
                  className="flex-1 items-center justify-center rounded-2xl bg-status-warning py-3"
                >
                  <Text className="font-sans-semibold text-sm text-bg-canvas">
                    Ja, abbrechen
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>

        {/* Mitte: Ruhiger 1-Tipp-Umschalter („Atem-Kreis“ / „Ablauf“) + zentraler Fokus */}
        <View className="items-center justify-center">
          {hasBlockAnimation && state.status !== "transition" ? (
            <View
              testID="player-view-toggle"
              className="mb-3 flex-row items-center rounded-full border border-border-subtle bg-surface p-1"
            >
              <Pressable
                testID="player-view-toggle-breath"
                accessibilityRole="button"
                accessibilityLabel="Atem-Kreis anzeigen"
                accessibilityState={{
                  selected: effectiveCenterView === "breath",
                }}
                onPress={() => setCenterViewMode("breath")}
                className={`rounded-full px-4 py-1.5 active:opacity-80 ${
                  effectiveCenterView === "breath" ? "bg-brand-soft" : ""
                }`}
              >
                <Text
                  className={`font-sans-medium text-xs ${
                    effectiveCenterView === "breath"
                      ? "text-brand-primary"
                      : "text-secondary"
                  }`}
                >
                  Atem-Kreis
                </Text>
              </Pressable>

              <Pressable
                testID="player-view-toggle-animation"
                accessibilityRole="button"
                accessibilityLabel="Ablauf anzeigen"
                accessibilityState={{
                  selected: effectiveCenterView === "animation",
                }}
                onPress={() => setCenterViewMode("animation")}
                className={`rounded-full px-4 py-1.5 active:opacity-80 ${
                  effectiveCenterView === "animation" ? "bg-brand-soft" : ""
                }`}
              >
                <Text
                  className={`font-sans-medium text-xs ${
                    effectiveCenterView === "animation"
                      ? "text-brand-primary"
                      : "text-secondary"
                  }`}
                >
                  Ablauf
                </Text>
              </Pressable>
            </View>
          ) : null}

          {effectiveCenterView === "animation" ? (
            <View className="w-full items-center">
              <ExerciseAnimation
                testID="player-exercise-animation"
                animationKey={activeAnimationKey}
                width={248}
                height={176}
                paused={state.status !== "running"}
              />
              <Text
                testID="player-animation-remaining"
                className="mt-3 font-sans-medium text-sm text-secondary"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                Restzeit {formatDurationMMSS(state.remainingSeconds)}
              </Text>
            </View>
          ) : (
            <View className="items-center">
              <BreathCircle
                breathPattern={breathPattern}
                breathPhase={breathPhase}
                status={state.status}
                remainingSeconds={state.remainingSeconds}
                blockProgress={blockProgress}
                transitionRemainingSeconds={state.transitionRemainingSeconds}
              />
              {currentBlockCategory === "bandha" &&
              breathPhase &&
              state.status !== "transition" ? (
                <View
                  testID="player-bandha-phase-hint-badge"
                  className={`mt-1 rounded-full border border-border-subtle px-4 py-1.5 ${
                    breathPhase.phase === "hold_in" ||
                    breathPhase.phase === "hold_out"
                      ? "bg-surface"
                      : "bg-brand-soft"
                  }`}
                >
                  <Text
                    testID="player-bandha-phase-hint"
                    className={`font-sans-medium text-xs ${
                      breathPhase.phase === "hold_in" ||
                      breathPhase.phase === "hold_out"
                        ? "text-accent-warm"
                        : "text-brand-primary"
                    }`}
                  >
                    Beckenboden ·{" "}
                    {getBandhaPhaseHint(
                      breathPhase.phase,
                      currentBlock?.exerciseId
                    )}
                  </Text>
                </View>
              ) : null}
            </View>
          )}
        </View>

        {/* Darunter: Maximal 1–2 präzise anatomische Cues gleichzeitig */}
        <View
          testID="player-cues-card"
          className="rounded-3xl border border-border-subtle bg-surface p-5"
        >
          <Text className="font-sans-medium text-xs tracking-wide uppercase text-secondary">
            {state.status === "transition"
              ? "Vorbereitung auf nächsten Block"
              : "Ausrichtung"}
          </Text>
          {visibleCues.map((cue, index) => (
            <Text
              key={`${currentBlock?.blockId ?? "cue"}_${index}`}
              testID={`player-cue-${index}`}
              className={
                index === 0
                  ? "mt-2 font-sans text-sm leading-6 text-primary"
                  : "mt-1.5 font-sans text-sm leading-6 text-secondary"
              }
            >
              {cue}
            </Text>
          ))}
        </View>

        {/* Unten: Blind mit dem Daumen treffbare Steuerung */}
        <View className="mt-4">
          <View className="flex-row items-center justify-between px-2">
            {/* Dauer -30s */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dauer minus 30 Sekunden"
              disabled={!canAdjustDuration}
              onPress={() => adjustDuration(-30)}
              className={`h-14 min-w-[76px] items-center justify-center rounded-2xl border border-border-subtle bg-surface px-4 active:opacity-80 ${
                canAdjustDuration ? "" : "opacity-40"
              }`}
            >
              <Text
                className="font-sans-semibold text-sm text-primary"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                -30s
              </Text>
            </Pressable>

            {/* Zentraler Pause/Play-Button (80x80px, min. 72x72px, rounded-full) */}
            <Pressable
              testID="player-play-pause-button"
              accessibilityRole="button"
              accessibilityLabel={isPlaying ? "Pausieren" : "Fortsetzen"}
              onPress={handleTogglePlayPause}
              style={{ width: 80, height: 80 }}
              className="min-h-[72px] min-w-[72px] items-center justify-center rounded-full bg-brand-primary active:opacity-90"
            >
              {isPlaying ? (
                <Pause color={palette.bgCanvas} size={30} strokeWidth={1.5} />
              ) : (
                <Play
                  color={palette.bgCanvas}
                  size={30}
                  strokeWidth={1.5}
                  style={{ marginLeft: 3 }}
                />
              )}
            </Pressable>

            {/* Dauer +30s */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dauer plus 30 Sekunden"
              disabled={!canAdjustDuration}
              onPress={() => adjustDuration(30)}
              className={`h-14 min-w-[76px] items-center justify-center rounded-2xl border border-border-subtle bg-surface px-4 active:opacity-80 ${
                canAdjustDuration ? "" : "opacity-40"
              }`}
            >
              <Text
                className="font-sans-semibold text-sm text-primary"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                +30s
              </Text>
            </Pressable>
          </View>

          {/* Übung überspringen */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Übung überspringen"
            onPress={skipBlock}
            className="mt-4 flex-row items-center justify-center rounded-2xl border border-border-subtle bg-surface px-5 py-3.5 active:opacity-80"
          >
            <SkipForward
              color={palette.textSecondary}
              size={18}
              strokeWidth={1.5}
              style={{ marginRight: 8 }}
            />
            <Text className="font-sans-medium text-sm text-secondary">
              Übung überspringen
            </Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

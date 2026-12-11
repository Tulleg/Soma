import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";

import {
  audioEngine as defaultAudioEngine,
  nextAudioMode,
  setRemoteControlHandlers,
  type AudioEngine,
  type AudioMode,
} from "@/audio";
import { getActiveUserPlan, getDatabase, type AppDatabase } from "@/db";
import {
  INITIAL_SESSION_STATE,
  clearActiveSessionState,
  evaluateWeeklyProgression,
  getActiveSessionState,
  getCurrentBlock,
  getCurrentBreathPattern,
  getCurrentBreathPhase,
  getSessionLogs,
  parsePlanSessionId,
  recordCompletedSession,
  saveSessionStateSnapshot,
  sessionReducer,
  updateSessionLogFeedback,
  type ActiveSessionStateRecord,
  type BreathPattern,
  type BreathPhaseState,
  type PlayerStatus,
  type RestorableSessionSnapshot,
  type SessionBlock,
  type SessionDefinition,
  type SessionLogFeedbackInput,
  type SessionLogRecord,
  type SessionState,
  type WeeklyProgressionResult,
} from "@/engine";

const DEFAULT_TICK_POLL_MS = 250;

interface AudioSyncSnapshot {
  sessionId: string | null;
  status: PlayerStatus;
  currentBlockIndex: number;
  breathPhaseKey: string | null;
}

function buildBreathPhaseKey(
  blockIndex: number,
  breathPhase: BreathPhaseState | null
): string | null {
  if (!breathPhase) {
    return null;
  }
  return `${blockIndex}:${breathPhase.cycleIndex}:${breathPhase.phase}`;
}

export interface UseSessionPlayerOptions {
  /** Optionale Drizzle-DB-Instanz (Standard: lokale Expo-SQLite-Instanz). */
  db?: AppDatabase;
  /** Zeitquelle in Millisekunden für drift-resistente Berechnung (Standard: Date.now). */
  now?: () => number;
  /** Prüfintervall in ms für den Zeitstempel-Abgleich (Standard: 250ms). */
  tickIntervalMs?: number;
  /** Lädt beim Mount automatisch eine evtl. gespeicherte Session aus SQLite (Standard: true). */
  autoLoadPersistedState?: boolean;
  /** Optionale Audio-Engine-Instanz (Standard: globale hybride AudioEngine). */
  audioEngine?: AudioEngine;
  /** Initialer Audio-Modus (Standard: "voice_and_cues"). */
  initialAudioMode?: AudioMode;
  /** Aktiviert die Audio- & Sperrbildschirm-Synchronisierung (Standard: true). */
  enableAudio?: boolean;
}

export interface UseSessionPlayerResult {
  state: SessionState;
  currentBlock: SessionBlock | null;
  breathPattern: BreathPattern | null;
  breathPhase: BreathPhaseState | null;
  persistedSession: ActiveSessionStateRecord | null;
  lastCompletedLog: SessionLogRecord | null;
  lastProgressionResult: WeeklyProgressionResult | null;
  audioMode: AudioMode;
  isAudioAvailable: boolean;
  setAudioMode: (mode: AudioMode) => void;
  cycleAudioMode: () => void;
  loadSession: (session: SessionDefinition) => void;
  start: () => void;
  pause: () => void;
  resume: () => void;
  skipBlock: () => void;
  adjustDuration: (deltaSeconds: number) => void;
  abort: () => void;
  restoreSession: (
    session: SessionDefinition,
    snapshot?: RestorableSessionSnapshot,
    actualDurationSeconds?: number
  ) => boolean;
  refreshPersistedSession: () => ActiveSessionStateRecord | null;
  saveCompletedLogFeedback: (
    feedback: SessionLogFeedbackInput
  ) => SessionLogRecord | null;
}

/**
 * React-Hook für den Session-Player:
 * - Verbindet die deterministische State-Machine (`sessionReducer`) mit einem
 *   drift-resistenten Timer (`Date.now()`-Zeitstempel-Abgleich).
 * - Persistiert Pausen- & Blockwechsel-Zustände sekundenaktuell in `active_session_state`.
 * - Schreibt abgeschlossene Sessions automatisch in `session_logs` und räumt auf.
 * - Synchronisiert Audio-Cues, Sprachansagen sowie Sperrbildschirm-/Bluetooth-Remote-Events
 *   bidirektional über `audioEngine` und `playbackService`.
 */
export function useSessionPlayer(
  options: UseSessionPlayerOptions = {}
): UseSessionPlayerResult {
  const {
    db: injectedDb,
    now = Date.now,
    tickIntervalMs = DEFAULT_TICK_POLL_MS,
    autoLoadPersistedState = true,
    audioEngine: injectedAudioEngine,
    initialAudioMode = "voice_and_cues",
    enableAudio = true,
  } = options;

  const resolvedDb = useMemo(
    () => injectedDb ?? getDatabase(),
    [injectedDb]
  );
  const resolvedAudioEngine = injectedAudioEngine ?? defaultAudioEngine;

  const [state, dispatch] = useReducer(sessionReducer, INITIAL_SESSION_STATE);
  const [persistedSession, setPersistedSession] =
    useState<ActiveSessionStateRecord | null>(() =>
      autoLoadPersistedState ? getActiveSessionState(resolvedDb) : null
    );
  const [lastCompletedLog, setLastCompletedLog] =
    useState<SessionLogRecord | null>(null);
  const [lastProgressionResult, setLastProgressionResult] =
    useState<WeeklyProgressionResult | null>(null);
  const [audioMode, setAudioModeState] = useState<AudioMode>(() => {
    if (enableAudio && resolvedAudioEngine.getMode() !== initialAudioMode) {
      void resolvedAudioEngine.setMode(initialAudioMode);
    }
    return initialAudioMode;
  });

  const nowRef = useRef(now);
  nowRef.current = now;

  const stateRef = useRef<SessionState>(state);
  stateRef.current = state;

  const lastAnchorMsRef = useRef<number | null>(null);
  const prevStateRef = useRef<SessionState>(state);
  const skipNextPersistRef = useRef<boolean>(false);

  const currentBlock = useMemo(() => getCurrentBlock(state), [state]);
  const breathPattern = useMemo(() => getCurrentBreathPattern(state), [state]);
  const breathPhase = useMemo(() => getCurrentBreathPhase(state), [state]);

  const prevAudioSnapshotRef = useRef<AudioSyncSnapshot>({
    sessionId: state.sessionId,
    status: state.status,
    currentBlockIndex: state.currentBlockIndex,
    breathPhaseKey: buildBreathPhaseKey(state.currentBlockIndex, breathPhase),
  });

  const isTimerActive =
    state.status === "running" || state.status === "transition";

  // Drift-resistenter Timer: Abgleich gegen reale Systemzeit (Date.now)
  useEffect(() => {
    if (!isTimerActive) {
      lastAnchorMsRef.current = null;
      return;
    }

    if (lastAnchorMsRef.current === null) {
      lastAnchorMsRef.current = nowRef.current();
    }

    const pollMs = Math.max(50, Math.floor(tickIntervalMs));
    const intervalId = setInterval(() => {
      const anchor = lastAnchorMsRef.current;
      if (anchor === null) {
        lastAnchorMsRef.current = nowRef.current();
        return;
      }

      const currentMs = nowRef.current();
      const elapsedMs = currentMs - anchor;
      if (elapsedMs >= 1000) {
        const wholeSeconds = Math.floor(elapsedMs / 1000);
        // Verschiebe Anchor exakt um ganze Sekunden -> kein kumulativer Drift
        lastAnchorMsRef.current = anchor + wholeSeconds * 1000;
        dispatch({ type: "TICK", seconds: wholeSeconds });
      }
    }, pollMs);

    return () => {
      clearInterval(intervalId);
    };
  }, [isTimerActive, tickIntervalMs]);

  // SQLite-Persistenz für Pause, Blockwechsel, Resume & Abschluss
  useEffect(() => {
    const prev = prevStateRef.current;
    prevStateRef.current = state;

    if (skipNextPersistRef.current) {
      skipNextPersistRef.current = false;
      return;
    }

    const nowIso = new Date(nowRef.current()).toISOString();

    if (prev.status !== "completed" && state.status === "completed") {
      if (state.sessionId !== null && state.mode !== null) {
        const log = recordCompletedSession(resolvedDb, {
          session_id: state.sessionId,
          mode: state.mode,
          completed_at: nowIso,
          actual_duration_seconds: state.actualDurationSeconds,
          stress_before: state.stressBefore,
        });
        if (state.mode === "plan") {
          const parsedPlanRef = parsePlanSessionId(state.sessionId);
          const targetPlanId =
            parsedPlanRef?.planId ?? getActiveUserPlan(resolvedDb)?.plan_id;
          if (targetPlanId) {
            const allLogs = getSessionLogs(resolvedDb);
            const progressionResult = evaluateWeeklyProgression(
              targetPlanId,
              allLogs,
              { db: resolvedDb }
            );
            setLastProgressionResult(progressionResult);
          }
        }
        setLastCompletedLog(log);
        setPersistedSession(null);
      }
      return;
    }

    if (state.sessionId === null || state.mode === null) {
      return;
    }

    const becamePaused = prev.status !== "paused" && state.status === "paused";
    const adjustedWhilePaused =
      prev.status === "paused" &&
      state.status === "paused" &&
      prev.remainingSeconds !== state.remainingSeconds;
    const blockChangedWhileActive =
      prev.currentBlockIndex !== state.currentBlockIndex &&
      (state.status === "running" ||
        state.status === "transition" ||
        state.status === "paused");
    const startedOrResumed =
      (prev.status === "idle" || prev.status === "paused") &&
      (state.status === "running" || state.status === "transition");

    if (
      becamePaused ||
      adjustedWhilePaused ||
      blockChangedWhileActive ||
      startedOrResumed
    ) {
      const saved = saveSessionStateSnapshot(resolvedDb, state, nowIso);
      setPersistedSession(saved);
    }
  }, [state, resolvedDb]);

  // Audio-Engine-Synchronisierung (Blockstart, Blockwechsel, Atemphasen, Pause, Abschluss)
  useEffect(() => {
    const prev = prevAudioSnapshotRef.current;
    const currentPhaseKey = buildBreathPhaseKey(
      state.currentBlockIndex,
      breathPhase
    );

    prevAudioSnapshotRef.current = {
      sessionId: state.sessionId,
      status: state.status,
      currentBlockIndex: state.currentBlockIndex,
      breathPhaseKey: currentPhaseKey,
    };

    if (!enableAudio) {
      return;
    }

    const totalBlocks = state.blocks.length;
    const blockNumber =
      totalBlocks > 0 ? Math.min(totalBlocks, state.currentBlockIndex + 1) : 0;
    const metadata = {
      sessionTitle: state.title,
      blockNameDe: currentBlock?.nameDe ?? state.title,
      blockNumber,
      totalBlocks,
    };

    // 1. Session abgeschlossen -> Abschluss-Signal
    if (prev.status !== "completed" && state.status === "completed") {
      void resolvedAudioEngine.playSessionComplete(metadata);
      return;
    }

    // 2. Session abgebrochen -> Audio stoppen & Notification entfernen
    if (prev.sessionId !== null && state.sessionId === null) {
      void resolvedAudioEngine.stop();
      return;
    }

    // 3. Session pausiert -> Audio pausieren (Sperrbildschirm bleibt bereit)
    if (
      prev.status !== "paused" &&
      state.status === "paused" &&
      (prev.status === "running" || prev.status === "transition")
    ) {
      void resolvedAudioEngine.pause();
      return;
    }

    // 4. Blockwechsel im pausierten Zustand -> nur Metadaten aktualisieren
    if (
      prev.status === "paused" &&
      state.status === "paused" &&
      prev.currentBlockIndex !== state.currentBlockIndex
    ) {
      void resolvedAudioEngine.updateNowPlaying(metadata);
      return;
    }

    // 5. Eintritt in Übergangsphase (Blockwechsel)
    if (state.status === "transition") {
      if (prev.status === "paused") {
        void resolvedAudioEngine.resume();
        void resolvedAudioEngine.updateNowPlaying(metadata);
      } else if (
        prev.status !== "transition" ||
        prev.currentBlockIndex !== state.currentBlockIndex
      ) {
        void resolvedAudioEngine.playBlockTransition(metadata);
      }
      return;
    }

    // 6. Aktiver Übungsblock läuft
    if (state.status === "running" && currentBlock) {
      const resumedFromPaused = prev.status === "paused";
      const blockChanged = prev.currentBlockIndex !== state.currentBlockIndex;
      const startedNewBlock =
        prev.status === "idle" ||
        prev.status === "transition" ||
        prev.sessionId !== state.sessionId ||
        blockChanged;

      if (resumedFromPaused && !blockChanged) {
        void resolvedAudioEngine.resume();
        void resolvedAudioEngine.updateNowPlaying(metadata);
        return;
      }

      if (startedNewBlock) {
        const includeTransitionCue =
          blockChanged && prev.status !== "transition";
        void resolvedAudioEngine.playBlockStart({
          ...metadata,
          audioAssetKey: currentBlock.audioAssetKey,
          includeTransitionCue,
          initialBreathPhase: breathPhase?.phase ?? null,
        });
        return;
      }

      // Gleicher laufender Block: Wechsel der Atemphase erkennen
      if (breathPhase && currentPhaseKey !== prev.breathPhaseKey) {
        void resolvedAudioEngine.playBreathPhase(breathPhase.phase, metadata);
      }
    }
  }, [state, currentBlock, breathPhase, enableAudio, resolvedAudioEngine]);

  const setAudioMode = useCallback(
    (nextMode: AudioMode) => {
      setAudioModeState(nextMode);
      if (enableAudio) {
        void resolvedAudioEngine.setMode(nextMode);
      }
    },
    [enableAudio, resolvedAudioEngine]
  );

  const cycleAudioMode = useCallback(() => {
    setAudioModeState((prevMode) => {
      const nextMode = nextAudioMode(prevMode);
      if (enableAudio) {
        void resolvedAudioEngine.setMode(nextMode);
      }
      return nextMode;
    });
  }, [enableAudio, resolvedAudioEngine]);

  const loadSession = useCallback((session: SessionDefinition) => {
    setLastCompletedLog(null);
    setLastProgressionResult(null);
    dispatch({ type: "LOAD_SESSION", session });
  }, []);

  const start = useCallback(() => {
    dispatch({ type: "START" });
  }, []);

  const pause = useCallback(() => {
    dispatch({ type: "PAUSE" });
  }, []);

  const resume = useCallback(() => {
    dispatch({ type: "RESUME" });
  }, []);

  const skipBlock = useCallback(() => {
    dispatch({ type: "SKIP_BLOCK" });
  }, []);

  const adjustDuration = useCallback((deltaSeconds: number) => {
    dispatch({ type: "ADJUST_DURATION", deltaSeconds });
  }, []);

  const abort = useCallback(() => {
    clearActiveSessionState(resolvedDb);
    setPersistedSession(null);
    lastAnchorMsRef.current = null;
    dispatch({ type: "ABORT" });
  }, [resolvedDb]);

  const refreshPersistedSession = useCallback(() => {
    const active = getActiveSessionState(resolvedDb);
    setPersistedSession(active);
    return active;
  }, [resolvedDb]);

  const saveCompletedLogFeedback = useCallback(
    (feedback: SessionLogFeedbackInput): SessionLogRecord | null => {
      if (!lastCompletedLog) {
        return null;
      }
      const updated = updateSessionLogFeedback(
        lastCompletedLog.log_id,
        feedback,
        resolvedDb
      );
      if (updated) {
        setLastCompletedLog(updated);
      }
      return updated;
    },
    [lastCompletedLog, resolvedDb]
  );

  const restoreSession = useCallback(
    (
      session: SessionDefinition,
      snapshot?: RestorableSessionSnapshot,
      actualDurationSeconds?: number
    ): boolean => {
      const targetSnapshot = snapshot ?? getActiveSessionState(resolvedDb);
      if (!targetSnapshot || targetSnapshot.session_id !== session.sessionId) {
        return false;
      }

      skipNextPersistRef.current = true;
      dispatch({
        type: "RESTORE_STATE",
        session,
        snapshot: targetSnapshot,
        actualDurationSeconds,
      });
      return true;
    },
    [resolvedDb]
  );

  // Bidirektionale Anbindung: Sperrbildschirm- & Bluetooth-Remote-Events -> sessionMachine
  useEffect(() => {
    if (!enableAudio) {
      return;
    }

    const unregister = setRemoteControlHandlers({
      onPlay: () => {
        const currentStatus = stateRef.current.status;
        if (currentStatus === "paused") {
          resume();
        } else if (
          currentStatus === "idle" &&
          stateRef.current.blocks.length > 0
        ) {
          start();
        }
      },
      onPause: () => {
        const currentStatus = stateRef.current.status;
        if (currentStatus === "running" || currentStatus === "transition") {
          pause();
        }
      },
      onNext: () => {
        const currentStatus = stateRef.current.status;
        if (
          currentStatus === "running" ||
          currentStatus === "transition" ||
          currentStatus === "paused"
        ) {
          skipBlock();
        }
      },
      onStop: () => {
        abort();
      },
    });

    return () => {
      unregister();
    };
  }, [enableAudio, start, pause, resume, skipBlock, abort]);

  // Cleanup beim Verlassen des Players
  useEffect(() => {
    return () => {
      if (enableAudio && stateRef.current.sessionId !== null) {
        void resolvedAudioEngine.stop();
      }
    };
  }, [enableAudio, resolvedAudioEngine]);

  return {
    state,
    currentBlock,
    breathPattern,
    breathPhase,
    persistedSession,
    lastCompletedLog,
    lastProgressionResult,
    audioMode,
    isAudioAvailable: resolvedAudioEngine.isAvailable(),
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
    refreshPersistedSession,
    saveCompletedLogFeedback,
  };
}

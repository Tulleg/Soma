import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";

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
  type ActiveSessionStateRecord,
  type BreathPattern,
  type BreathPhaseState,
  type RestorableSessionSnapshot,
  type SessionBlock,
  type SessionDefinition,
  type SessionLogRecord,
  type SessionState,
  type WeeklyProgressionResult,
} from "@/engine";

const DEFAULT_TICK_POLL_MS = 250;

export interface UseSessionPlayerOptions {
  /** Optionale Drizzle-DB-Instanz (Standard: lokale Expo-SQLite-Instanz). */
  db?: AppDatabase;
  /** Zeitquelle in Millisekunden für drift-resistente Berechnung (Standard: Date.now). */
  now?: () => number;
  /** Prüfintervall in ms für den Zeitstempel-Abgleich (Standard: 250ms). */
  tickIntervalMs?: number;
  /** Lädt beim Mount automatisch eine evtl. gespeicherte Session aus SQLite (Standard: true). */
  autoLoadPersistedState?: boolean;
}

export interface UseSessionPlayerResult {
  state: SessionState;
  currentBlock: SessionBlock | null;
  breathPattern: BreathPattern | null;
  breathPhase: BreathPhaseState | null;
  persistedSession: ActiveSessionStateRecord | null;
  lastCompletedLog: SessionLogRecord | null;
  lastProgressionResult: WeeklyProgressionResult | null;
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
}

/**
 * React-Hook für den Session-Player:
 * - Verbindet die deterministische State-Machine (`sessionReducer`) mit einem
 *   drift-resistenten Timer (`Date.now()`-Zeitstempel-Abgleich).
 * - Persistiert Pausen- & Blockwechsel-Zustände sekundenaktuell in `active_session_state`.
 * - Schreibt abgeschlossene Sessions automatisch in `session_logs` und räumt auf.
 */
export function useSessionPlayer(
  options: UseSessionPlayerOptions = {}
): UseSessionPlayerResult {
  const {
    db: injectedDb,
    now = Date.now,
    tickIntervalMs = DEFAULT_TICK_POLL_MS,
    autoLoadPersistedState = true,
  } = options;

  const resolvedDb = useMemo(
    () => injectedDb ?? getDatabase(),
    [injectedDb]
  );

  const [state, dispatch] = useReducer(sessionReducer, INITIAL_SESSION_STATE);
  const [persistedSession, setPersistedSession] =
    useState<ActiveSessionStateRecord | null>(() =>
      autoLoadPersistedState ? getActiveSessionState(resolvedDb) : null
    );
  const [lastCompletedLog, setLastCompletedLog] =
    useState<SessionLogRecord | null>(null);
  const [lastProgressionResult, setLastProgressionResult] =
    useState<WeeklyProgressionResult | null>(null);

  const nowRef = useRef(now);
  nowRef.current = now;

  const lastAnchorMsRef = useRef<number | null>(null);
  const prevStateRef = useRef<SessionState>(state);
  const skipNextPersistRef = useRef<boolean>(false);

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

  const currentBlock = useMemo(() => getCurrentBlock(state), [state]);
  const breathPattern = useMemo(() => getCurrentBreathPattern(state), [state]);
  const breathPhase = useMemo(() => getCurrentBreathPhase(state), [state]);

  return {
    state,
    currentBlock,
    breathPattern,
    breathPhase,
    persistedSession,
    lastCompletedLog,
    lastProgressionResult,
    loadSession,
    start,
    pause,
    resume,
    skipBlock,
    adjustDuration,
    abort,
    restoreSession,
    refreshPersistedSession,
  };
}

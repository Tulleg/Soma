import type {
  ExerciseCategory,
  SessionMode,
  SessionStatus,
  TimerTargetType,
} from "@/db/validation";

import {
  createBreathPattern,
  formatBreathRatio,
  getBreathPhaseAt,
  parseBreathRatio,
  type BreathPattern,
  type BreathPhaseState,
} from "./breathParser";

export const DEFAULT_TRANSITION_SECONDS = 5;
export const MIN_BLOCK_REMAINING_SECONDS = 1;
export const MAX_BLOCK_REMAINING_SECONDS = 7200;

export type PlayerStatus =
  | "idle"
  | "running"
  | "paused"
  | "transition"
  | "completed";

export interface SessionBlock {
  blockId: string;
  exerciseId: string | null;
  category?: ExerciseCategory | null;
  nameDe: string;
  nameSanskrit?: string | null;
  durationSeconds: number;
  breathRatio: string | null;
  anatomicalCues: string[];
  audioAssetKey?: string | null;
  animationAssetKey?: string | null;
}

export type FreeTimerAudioMode = "chime_vibration" | "subtle_voice";

export interface SessionDefinition {
  sessionId: string;
  mode: SessionMode;
  title?: string;
  blocks: SessionBlock[];
  transitionDurationSeconds?: number;
  audioMode?: FreeTimerAudioMode;
  stressBefore?: number | null;
}

export interface RestorableSessionSnapshot {
  session_id: string;
  mode: SessionMode;
  status: SessionStatus;
  current_block_index: number;
  remaining_seconds: number;
  updated_at?: string;
}

export interface SessionState {
  sessionId: string | null;
  mode: SessionMode | null;
  title: string | null;
  status: PlayerStatus;
  blocks: SessionBlock[];
  currentBlockIndex: number;
  currentBlockDurationSeconds: number;
  remainingSeconds: number;
  blockElapsedSeconds: number;
  transitionDurationSeconds: number;
  transitionRemainingSeconds: number;
  pausedFromStatus: "running" | "transition" | null;
  actualDurationSeconds: number;
  stressBefore: number | null;
}

export type SessionAction =
  | { type: "LOAD_SESSION"; session: SessionDefinition }
  | { type: "START" }
  | { type: "TICK"; seconds?: number }
  | { type: "PAUSE" }
  | { type: "RESUME" }
  | { type: "SKIP_BLOCK" }
  | { type: "ADJUST_DURATION"; deltaSeconds: number }
  | { type: "ABORT" }
  | {
      type: "RESTORE_STATE";
      session: SessionDefinition;
      snapshot: RestorableSessionSnapshot;
      actualDurationSeconds?: number;
    };

export const INITIAL_SESSION_STATE: SessionState = {
  sessionId: null,
  mode: null,
  title: null,
  status: "idle",
  blocks: [],
  currentBlockIndex: 0,
  currentBlockDurationSeconds: 0,
  remainingSeconds: 0,
  blockElapsedSeconds: 0,
  transitionDurationSeconds: DEFAULT_TRANSITION_SECONDS,
  transitionRemainingSeconds: 0,
  pausedFromStatus: null,
  actualDurationSeconds: 0,
  stressBefore: null,
};

function sanitizeStressRating(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  const rounded = Math.trunc(value);
  if (rounded < 1 || rounded > 5) {
    return null;
  }
  return rounded;
}

function sanitizeDuration(seconds: number): number {
  if (!Number.isFinite(seconds)) {
    return MIN_BLOCK_REMAINING_SECONDS;
  }
  return Math.min(
    MAX_BLOCK_REMAINING_SECONDS,
    Math.max(MIN_BLOCK_REMAINING_SECONDS, Math.floor(seconds))
  );
}

function sanitizeTransitionDuration(seconds: number | undefined): number {
  if (seconds === undefined || !Number.isFinite(seconds)) {
    return DEFAULT_TRANSITION_SECONDS;
  }
  return Math.max(0, Math.floor(seconds));
}

function sanitizeBlocks(blocks: SessionBlock[]): SessionBlock[] {
  return blocks.map((block) => ({
    ...block,
    durationSeconds: sanitizeDuration(block.durationSeconds),
    anatomicalCues: [...block.anatomicalCues],
  }));
}

function advanceAfterCurrentBlock(
  state: SessionState,
  options: { useTransition: boolean; targetActiveStatus: "running" | "paused" }
): SessionState {
  const nextIndex = state.currentBlockIndex + 1;

  if (nextIndex >= state.blocks.length) {
    return {
      ...state,
      status: "completed",
      remainingSeconds: 0,
      transitionRemainingSeconds: 0,
      pausedFromStatus: null,
    };
  }

  const nextBlock = state.blocks[nextIndex];
  const shouldEnterTransition =
    options.useTransition &&
    options.targetActiveStatus === "running" &&
    state.transitionDurationSeconds > 0;

  return {
    ...state,
    status: shouldEnterTransition ? "transition" : options.targetActiveStatus,
    currentBlockIndex: nextIndex,
    currentBlockDurationSeconds: nextBlock.durationSeconds,
    remainingSeconds: nextBlock.durationSeconds,
    blockElapsedSeconds: 0,
    transitionRemainingSeconds: shouldEnterTransition
      ? state.transitionDurationSeconds
      : 0,
    pausedFromStatus: null,
  };
}

function stepOneSecond(state: SessionState): SessionState {
  if (state.status === "transition") {
    const nextTransitionRemaining = state.transitionRemainingSeconds - 1;
    if (nextTransitionRemaining <= 0) {
      return {
        ...state,
        status: "running",
        transitionRemainingSeconds: 0,
      };
    }
    return {
      ...state,
      transitionRemainingSeconds: nextTransitionRemaining,
    };
  }

  if (state.status !== "running") {
    return state;
  }

  if (state.remainingSeconds <= 0) {
    return advanceAfterCurrentBlock(state, {
      useTransition: true,
      targetActiveStatus: "running",
    });
  }

  const nextRemaining = state.remainingSeconds - 1;
  const nextBlockElapsed = state.blockElapsedSeconds + 1;
  const nextActualDuration = state.actualDurationSeconds + 1;

  if (nextRemaining <= 0) {
    return advanceAfterCurrentBlock(
      {
        ...state,
        remainingSeconds: 0,
        blockElapsedSeconds: nextBlockElapsed,
        actualDurationSeconds: nextActualDuration,
      },
      {
        useTransition: true,
        targetActiveStatus: "running",
      }
    );
  }

  return {
    ...state,
    remainingSeconds: nextRemaining,
    blockElapsedSeconds: nextBlockElapsed,
    actualDurationSeconds: nextActualDuration,
  };
}

/**
 * Reine, deterministische State-Machine für alle drei Session-Modi
 * ("plan", "single_exercise", "free_timer").
 */
export function sessionReducer(
  state: SessionState,
  action: SessionAction
): SessionState {
  switch (action.type) {
    case "LOAD_SESSION": {
      const blocks = sanitizeBlocks(action.session.blocks);
      if (blocks.length === 0) {
        return { ...INITIAL_SESSION_STATE };
      }

      const firstBlock = blocks[0];
      return {
        sessionId: action.session.sessionId,
        mode: action.session.mode,
        title: action.session.title ?? firstBlock.nameDe,
        status: "idle",
        blocks,
        currentBlockIndex: 0,
        currentBlockDurationSeconds: firstBlock.durationSeconds,
        remainingSeconds: firstBlock.durationSeconds,
        blockElapsedSeconds: 0,
        transitionDurationSeconds: sanitizeTransitionDuration(
          action.session.transitionDurationSeconds
        ),
        transitionRemainingSeconds: 0,
        pausedFromStatus: null,
        actualDurationSeconds: 0,
        stressBefore: sanitizeStressRating(action.session.stressBefore),
      };
    }

    case "START": {
      if (state.status !== "idle" || state.blocks.length === 0) {
        return state;
      }
      return {
        ...state,
        status: "running",
        pausedFromStatus: null,
      };
    }

    case "TICK": {
      if (state.status !== "running" && state.status !== "transition") {
        return state;
      }
      const rawSteps = action.seconds ?? 1;
      if (!Number.isFinite(rawSteps) || rawSteps < 1) {
        return state;
      }
      const steps = Math.floor(rawSteps);
      let nextState = state;
      for (let i = 0; i < steps; i++) {
        if (nextState.status !== "running" && nextState.status !== "transition") {
          break;
        }
        nextState = stepOneSecond(nextState);
      }
      return nextState;
    }

    case "PAUSE": {
      if (state.status !== "running" && state.status !== "transition") {
        return state;
      }
      return {
        ...state,
        status: "paused",
        pausedFromStatus: state.status,
      };
    }

    case "RESUME": {
      if (state.status !== "paused" || state.blocks.length === 0) {
        return state;
      }

      if (
        state.pausedFromStatus === "transition" &&
        state.transitionRemainingSeconds > 0
      ) {
        return {
          ...state,
          status: "transition",
          pausedFromStatus: null,
        };
      }

      // Randfall: Session wurde bei remaining_seconds === 0 pausiert oder wiederhergestellt.
      if (state.remainingSeconds <= 0) {
        return advanceAfterCurrentBlock(state, {
          useTransition: true,
          targetActiveStatus: "running",
        });
      }

      return {
        ...state,
        status: "running",
        pausedFromStatus: null,
      };
    }

    case "SKIP_BLOCK": {
      if (
        state.blocks.length === 0 ||
        state.status === "idle" ||
        state.status === "completed"
      ) {
        return state;
      }

      const targetStatus: "running" | "paused" =
        state.status === "paused" ? "paused" : "running";

      return advanceAfterCurrentBlock(state, {
        useTransition: false,
        targetActiveStatus: targetStatus,
      });
    }

    case "ADJUST_DURATION": {
      if (state.status !== "running" && state.status !== "paused") {
        return state;
      }
      if (!Number.isFinite(action.deltaSeconds) || action.deltaSeconds === 0) {
        return state;
      }

      const delta = Math.trunc(action.deltaSeconds);
      const nextRemaining = Math.min(
        MAX_BLOCK_REMAINING_SECONDS,
        Math.max(MIN_BLOCK_REMAINING_SECONDS, state.remainingSeconds + delta)
      );
      const appliedDelta = nextRemaining - state.remainingSeconds;
      const nextBlockDuration = Math.max(
        state.blockElapsedSeconds + nextRemaining,
        state.currentBlockDurationSeconds + appliedDelta
      );

      return {
        ...state,
        remainingSeconds: nextRemaining,
        currentBlockDurationSeconds: nextBlockDuration,
      };
    }

    case "ABORT": {
      return { ...INITIAL_SESSION_STATE };
    }

    case "RESTORE_STATE": {
      const blocks = sanitizeBlocks(action.session.blocks);
      if (blocks.length === 0) {
        return { ...INITIAL_SESSION_STATE };
      }

      const transitionDurationSeconds = sanitizeTransitionDuration(
        action.session.transitionDurationSeconds
      );

      const snapshotStatus = action.snapshot.status;
      const rawBlockIndex = Number.isInteger(action.snapshot.current_block_index)
        ? action.snapshot.current_block_index
        : 0;

      if (snapshotStatus === "completed" || rawBlockIndex >= blocks.length) {
        const lastIndex = blocks.length - 1;
        const totalPlanned = blocks.reduce(
          (sum, block) => sum + block.durationSeconds,
          0
        );
        return {
          sessionId: action.snapshot.session_id,
          mode: action.snapshot.mode,
          title: action.session.title ?? blocks[0].nameDe,
          status: "completed",
          blocks,
          currentBlockIndex: lastIndex,
          currentBlockDurationSeconds: blocks[lastIndex].durationSeconds,
          remainingSeconds: 0,
          blockElapsedSeconds: blocks[lastIndex].durationSeconds,
          transitionDurationSeconds,
          transitionRemainingSeconds: 0,
          pausedFromStatus: null,
          actualDurationSeconds: action.actualDurationSeconds ?? totalPlanned,
          stressBefore: sanitizeStressRating(action.session.stressBefore),
        };
      }

      const clampedIndex = Math.max(0, rawBlockIndex);
      const activeBlock = blocks[clampedIndex];
      const remainingSeconds = Number.isFinite(action.snapshot.remaining_seconds)
        ? Math.min(
            MAX_BLOCK_REMAINING_SECONDS,
            Math.max(0, Math.floor(action.snapshot.remaining_seconds))
          )
        : activeBlock.durationSeconds;

      const currentBlockDurationSeconds = Math.max(
        activeBlock.durationSeconds,
        remainingSeconds
      );
      const blockElapsedSeconds = Math.max(
        0,
        currentBlockDurationSeconds - remainingSeconds
      );

      const previousBlocksDuration = blocks
        .slice(0, clampedIndex)
        .reduce((sum, block) => sum + block.durationSeconds, 0);

      // Eine unterbrochene "running"-Session wird beim Neustart sicher im Zustand "paused" wiederhergestellt.
      const restoredStatus: PlayerStatus =
        snapshotStatus === "idle" ? "idle" : "paused";

      return {
        sessionId: action.snapshot.session_id,
        mode: action.snapshot.mode,
        title: action.session.title ?? activeBlock.nameDe,
        status: restoredStatus,
        blocks,
        currentBlockIndex: clampedIndex,
        currentBlockDurationSeconds,
        remainingSeconds,
        blockElapsedSeconds,
        transitionDurationSeconds,
        transitionRemainingSeconds: 0,
        pausedFromStatus: restoredStatus === "paused" ? "running" : null,
        actualDurationSeconds:
          action.actualDurationSeconds ??
          previousBlocksDuration + blockElapsedSeconds,
        stressBefore: sanitizeStressRating(action.session.stressBefore),
      };
    }
  }
}

/**
 * Liefert den aktuell aktiven Übungsblock oder null, falls keine Session geladen ist.
 */
export function getCurrentBlock(state: SessionState): SessionBlock | null {
  if (
    state.blocks.length === 0 ||
    state.currentBlockIndex < 0 ||
    state.currentBlockIndex >= state.blocks.length
  ) {
    return null;
  }
  return state.blocks[state.currentBlockIndex];
}

/**
 * Parst das breath_ratio des aktuellen Blocks (oder null, falls kein Atem-Takt vorhanden).
 */
export function getCurrentBreathPattern(
  state: SessionState
): BreathPattern | null {
  const block = getCurrentBlock(state);
  if (!block || block.breathRatio === null) {
    return null;
  }
  return parseBreathRatio(block.breathRatio);
}

/**
 * Berechnet die aktuelle Atemphase für den laufenden Block.
 * Gibt während "idle", "transition", "completed" oder ohne breath_ratio `null` zurück.
 */
export function getCurrentBreathPhase(
  state: SessionState
): BreathPhaseState | null {
  if (state.status !== "running" && state.status !== "paused") {
    return null;
  }
  const pattern = getCurrentBreathPattern(state);
  if (!pattern) {
    return null;
  }
  return getBreathPhaseAt(pattern, state.blockElapsedSeconds);
}

export interface FreeTimerConfig {
  sessionId: string;
  label: string;
  inhaleSec: number;
  holdInSec: number;
  exhaleSec: number;
  holdOutSec: number;
  targetType: TimerTargetType;
  targetValue: number;
  audioMode?: FreeTimerAudioMode;
}

/**
 * Erzeugt eine SessionDefinition im Modus "free_timer" (z. B. aus custom_timer_presets).
 */
export function createFreeTimerSession(
  config: FreeTimerConfig
): SessionDefinition {
  const pattern = createBreathPattern(
    config.inhaleSec,
    config.holdInSec,
    config.exhaleSec,
    config.holdOutSec
  );
  const safeTarget = Math.max(1, Math.floor(config.targetValue));
  const durationSeconds =
    config.targetType === "minutes"
      ? safeTarget * 60
      : safeTarget * pattern.cycleDurationSec;

  return {
    sessionId: config.sessionId,
    mode: "free_timer",
    title: config.label,
    transitionDurationSeconds: 0,
    audioMode: config.audioMode,
    blocks: [
      {
        blockId: `${config.sessionId}_block_0`,
        exerciseId: null,
        nameDe: config.label,
        durationSeconds,
        breathRatio: formatBreathRatio(pattern),
        anatomicalCues: [
          "Aufrecht sitzen, Schultern entspannt und Kiefer locker lassen.",
          "Ruhig und gleichmäßig durch die Nase dem angezeigten Atemrhythmus folgen.",
        ],
      },
    ],
  };
}

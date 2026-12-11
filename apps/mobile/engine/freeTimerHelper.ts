import type { TimerPresetRecord } from "@/db/queries";
import type { TimerTargetType } from "@/db/validation";

import { createBreathPattern, formatBreathRatio } from "./breathParser";
import {
  createFreeTimerSession,
  type FreeTimerAudioMode,
  type SessionDefinition,
} from "./sessionMachine";

export const FREE_TIMER_LIMITS = {
  inhaleSec: { min: 1, max: 60 },
  holdInSec: { min: 0, max: 60 },
  exhaleSec: { min: 1, max: 60 },
  holdOutSec: { min: 0, max: 60 },
  targetMinutes: { min: 1, max: 120 },
  targetRounds: { min: 1, max: 120 },
} as const;

export type FreeTimerField =
  | "inhaleSec"
  | "holdInSec"
  | "exhaleSec"
  | "holdOutSec"
  | "targetValue";

export interface FreeTimerInput {
  inhaleSec: number;
  holdInSec: number;
  exhaleSec: number;
  holdOutSec: number;
  targetType: TimerTargetType;
  targetValue: number;
}

export interface FreeTimerCalculation extends FreeTimerInput {
  breathRatio: string;
  cycleDurationSeconds: number;
  durationSeconds: number;
  estimatedRounds: number;
}

export interface BuildFreeTimerSessionOptions extends FreeTimerInput {
  sessionId?: string;
  presetId?: string | null;
  label?: string;
  audioMode?: FreeTimerAudioMode;
}

/**
 * Begrenzt einen ganzzahligen Stepper-Wert sicher auf [min, max].
 */
export function clampStepperValue(
  value: number,
  min: number,
  max: number
): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

/**
 * Wendet eine Stepper-Änderung (+/- delta) unter Einhaltung der Feldgrenzen an
 * (Einatmen/Ausatmen mindestens 1 Sekunde, Halten/Pause ab 0 Sekunden).
 */
export function stepFreeTimerValue(
  field: FreeTimerField,
  currentValue: number,
  delta: number,
  targetType: TimerTargetType = "minutes"
): number {
  const limits =
    field === "targetValue"
      ? targetType === "minutes"
        ? FREE_TIMER_LIMITS.targetMinutes
        : FREE_TIMER_LIMITS.targetRounds
      : FREE_TIMER_LIMITS[field];

  return clampStepperValue(currentValue + delta, limits.min, limits.max);
}

/**
 * Formatiert ein gespeichertes Timer-Preset in den DATA_CONTRACT-konformen
 * breath_ratio-String (z. B. "4-0-8" oder "4-4-4-4").
 */
export function formatPresetBreathRatio(
  preset: Pick<
    TimerPresetRecord,
    "inhale_sec" | "hold_in_sec" | "exhale_sec" | "hold_out_sec"
  >
): string {
  const pattern = createBreathPattern(
    preset.inhale_sec,
    preset.hold_in_sec,
    preset.exhale_sec,
    preset.hold_out_sec
  );
  return formatBreathRatio(pattern);
}

/**
 * Berechnet aus der Timer-Konfiguration deterministisch den `breath_ratio`-String
 * sowie die exakte `duration_seconds` für Minuten- und Runden-Ziele.
 */
export function calculateFreeTimer(input: FreeTimerInput): FreeTimerCalculation {
  const pattern = createBreathPattern(
    input.inhaleSec,
    input.holdInSec,
    input.exhaleSec,
    input.holdOutSec
  );

  if (
    input.inhaleSec > FREE_TIMER_LIMITS.inhaleSec.max ||
    input.holdInSec > FREE_TIMER_LIMITS.holdInSec.max ||
    input.exhaleSec > FREE_TIMER_LIMITS.exhaleSec.max ||
    input.holdOutSec > FREE_TIMER_LIMITS.holdOutSec.max
  ) {
    throw new Error("Atem-Phasenlängen dürfen maximal 60 Sekunden betragen.");
  }

  if (!Number.isInteger(input.targetValue) || input.targetValue < 1) {
    throw new Error("Der Zielwert muss eine ganze Zahl größer als 0 sein.");
  }

  const maxTarget =
    input.targetType === "minutes"
      ? FREE_TIMER_LIMITS.targetMinutes.max
      : FREE_TIMER_LIMITS.targetRounds.max;

  if (input.targetValue > maxTarget) {
    throw new Error(`Der Zielwert darf maximal ${maxTarget} betragen.`);
  }

  const breathRatio = formatBreathRatio(pattern);
  const cycleDurationSeconds = pattern.cycleDurationSec;
  const durationSeconds =
    input.targetType === "minutes"
      ? input.targetValue * 60
      : input.targetValue * cycleDurationSeconds;

  const estimatedRounds =
    input.targetType === "rounds"
      ? input.targetValue
      : Math.max(1, Math.floor(durationSeconds / cycleDurationSeconds));

  return {
    inhaleSec: pattern.inhaleSec,
    holdInSec: pattern.holdInSec,
    exhaleSec: pattern.exhaleSec,
    holdOutSec: pattern.holdOutSec,
    targetType: input.targetType,
    targetValue: input.targetValue,
    breathRatio,
    cycleDurationSeconds,
    durationSeconds,
    estimatedRounds,
  };
}

/**
 * Erzeugt aus den gewählten Stepper-Werten ein valides SessionDefinition-Objekt
 * für den bestehenden Session-Player im Modus "free_timer".
 */
export function buildFreeTimerSession(
  options: BuildFreeTimerSessionOptions
): SessionDefinition {
  const calculated = calculateFreeTimer(options);
  const trimmedLabel = options.label?.trim();
  const label =
    trimmedLabel && trimmedLabel.length > 0
      ? trimmedLabel
      : `Freier Atemtimer (${calculated.breathRatio})`;

  const sessionId =
    options.sessionId ??
    (options.presetId
      ? `timer_${options.presetId}`
      : `timer_custom_${calculated.inhaleSec}_${calculated.holdInSec}_${calculated.exhaleSec}_${calculated.holdOutSec}_${calculated.targetType}_${calculated.targetValue}`);

  const baseSession = createFreeTimerSession({
    sessionId,
    label,
    inhaleSec: calculated.inhaleSec,
    holdInSec: calculated.holdInSec,
    exhaleSec: calculated.exhaleSec,
    holdOutSec: calculated.holdOutSec,
    targetType: calculated.targetType,
    targetValue: calculated.targetValue,
    audioMode: options.audioMode ?? "chime_vibration",
  });

  return {
    ...baseSession,
    audioMode: options.audioMode ?? "chime_vibration",
  };
}

import { BREATH_RATIO_REGEX } from "@/db/validation";

export type BreathPhase = "inhale" | "hold_in" | "exhale" | "hold_out";

export interface BreathPattern {
  inhaleSec: number;
  holdInSec: number;
  exhaleSec: number;
  holdOutSec: number;
  cycleDurationSec: number;
}

export interface BreathPhaseState {
  phase: BreathPhase;
  phaseDurationSec: number;
  phaseElapsedSec: number;
  phaseRemainingSec: number;
  phaseProgress: number;
  cycleIndex: number;
  cycleElapsedSec: number;
}

/**
 * Validiert und erstellt ein BreathPattern-Objekt aus numerischen Phasenlängen
 * (z. B. aus custom_timer_presets für den Modus "free_timer").
 */
export function createBreathPattern(
  inhaleSec: number,
  holdInSec: number,
  exhaleSec: number,
  holdOutSec = 0
): BreathPattern {
  const values = [inhaleSec, holdInSec, exhaleSec, holdOutSec];
  if (values.some((value) => !Number.isInteger(value))) {
    throw new Error(
      "Alle Atem-Phasenlängen müssen ganzzahlige Sekundenwerte sein."
    );
  }
  if (inhaleSec <= 0 || exhaleSec <= 0) {
    throw new Error(
      "Einatmen (inhaleSec) und Ausatmen (exhaleSec) müssen größer als 0 sein."
    );
  }
  if (holdInSec < 0 || holdOutSec < 0) {
    throw new Error(
      "Haltephasen (holdInSec, holdOutSec) dürfen nicht negativ sein."
    );
  }

  return {
    inhaleSec,
    holdInSec,
    exhaleSec,
    holdOutSec,
    cycleDurationSec: inhaleSec + holdInSec + exhaleSec + holdOutSec,
  };
}

/**
 * Parst einen breath_ratio-String aus DATA_CONTRACT.md
 * (z. B. "4-8-8", "4-0-8", "4-4-4-4" oder null) in ein BreathPattern-Objekt.
 *
 * - Bei `null` oder `undefined` wird `null` zurückgegeben (Übung ohne festen Atem-Takt).
 * - Bei ungültigem Format oder 0 Sekunden Ein-/Ausatmen wird ein Fehler geworfen.
 */
export function parseBreathRatio(
  ratio: string | null | undefined
): BreathPattern | null {
  if (ratio === null || ratio === undefined) {
    return null;
  }

  const trimmed = ratio.trim();
  const match = BREATH_RATIO_REGEX.exec(trimmed);
  if (!match) {
    throw new Error(
      `Ungültiges breath_ratio-Format: "${ratio}". Erwartet "<ein>-<halten>-<aus>" oder "<ein>-<halten>-<aus>-<leer>".`
    );
  }

  const inhaleSec = Number.parseInt(match[1], 10);
  const holdInSec = Number.parseInt(match[2], 10);
  const exhaleSec = Number.parseInt(match[3], 10);
  const holdOutSec = match[4] !== undefined ? Number.parseInt(match[4], 10) : 0;

  return createBreathPattern(inhaleSec, holdInSec, exhaleSec, holdOutSec);
}

/**
 * Formatiert ein BreathPattern zurück in einen DATA_CONTRACT-konformen String.
 */
export function formatBreathRatio(pattern: BreathPattern): string {
  if (pattern.holdOutSec > 0) {
    return `${pattern.inhaleSec}-${pattern.holdInSec}-${pattern.exhaleSec}-${pattern.holdOutSec}`;
  }
  return `${pattern.inhaleSec}-${pattern.holdInSec}-${pattern.exhaleSec}`;
}

/**
 * Berechnet deterministisch die aktuelle Atemphase ("inhale" | "hold_in" | "exhale" | "hold_out")
 * inklusive Fortschritt und Restzeit innerhalb der Phase aus den abgelaufenen Sekunden.
 * Phasen mit Länge 0 (z. B. holdInSec === 0 bei "4-0-8") werden sauber übersprungen.
 */
export function getBreathPhaseAt(
  pattern: BreathPattern,
  elapsedSeconds: number
): BreathPhaseState {
  const safeElapsed =
    Number.isFinite(elapsedSeconds) && elapsedSeconds > 0 ? elapsedSeconds : 0;

  const cycleDuration =
    pattern.inhaleSec +
    pattern.holdInSec +
    pattern.exhaleSec +
    pattern.holdOutSec;

  if (cycleDuration <= 0 || pattern.inhaleSec <= 0 || pattern.exhaleSec <= 0) {
    throw new Error("Ungültiges BreathPattern: Zyklusdauer muss > 0 sein.");
  }

  const cycleIndex = Math.floor(safeElapsed / cycleDuration);
  const rawCycleElapsed = safeElapsed - cycleIndex * cycleDuration;
  const cycleElapsedSec =
    rawCycleElapsed >= cycleDuration || rawCycleElapsed < 0
      ? 0
      : rawCycleElapsed;

  const inhaleEnd = pattern.inhaleSec;
  const holdInEnd = inhaleEnd + pattern.holdInSec;
  const exhaleEnd = holdInEnd + pattern.exhaleSec;

  let phase: BreathPhase;
  let phaseDurationSec: number;
  let phaseElapsedSec: number;

  if (cycleElapsedSec < inhaleEnd) {
    phase = "inhale";
    phaseDurationSec = pattern.inhaleSec;
    phaseElapsedSec = cycleElapsedSec;
  } else if (pattern.holdInSec > 0 && cycleElapsedSec < holdInEnd) {
    phase = "hold_in";
    phaseDurationSec = pattern.holdInSec;
    phaseElapsedSec = cycleElapsedSec - inhaleEnd;
  } else if (cycleElapsedSec < exhaleEnd) {
    phase = "exhale";
    phaseDurationSec = pattern.exhaleSec;
    phaseElapsedSec = cycleElapsedSec - holdInEnd;
  } else {
    phase = "hold_out";
    phaseDurationSec = pattern.holdOutSec;
    phaseElapsedSec = cycleElapsedSec - exhaleEnd;
  }

  const phaseRemainingSec = Math.max(0, phaseDurationSec - phaseElapsedSec);
  const phaseProgress =
    phaseDurationSec > 0
      ? Math.min(1, Math.max(0, phaseElapsedSec / phaseDurationSec))
      : 0;

  return {
    phase,
    phaseDurationSec,
    phaseElapsedSec,
    phaseRemainingSec,
    phaseProgress,
    cycleIndex,
    cycleElapsedSec,
  };
}

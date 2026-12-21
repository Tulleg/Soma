import type {
  ExerciseRecord,
  ProgressionRecord,
  SessionMode,
} from "@/db";
import {
  expandUserContraindications,
  filterSafeExercisesLocally,
  normalizeContraindication,
} from "@/services/planApi";

import {
  DEFAULT_TRANSITION_SECONDS,
  type SessionBlock,
  type SessionDefinition,
} from "./sessionMachine";

export type DailyMood = "normal" | "high_stress" | "low_time";
export type StressRating = 1 | 2 | 3 | 4 | 5;

export interface DailyMoodOption {
  readonly value: DailyMood;
  readonly label: string;
  readonly shortHint: string;
  readonly defaultStressBefore: StressRating | null;
}

export const DAILY_MOOD_OPTIONS: readonly DailyMoodOption[] = [
  {
    value: "normal",
    label: "Normal",
    shortHint: "Geplante Einheit unverändert",
    defaultStressBefore: null,
  },
  {
    value: "high_stress",
    label: "Stress hoch",
    shortHint: "Sanfter Nervensystem-Reset",
    defaultStressBefore: 4,
  },
  {
    value: "low_time",
    label: "Wenig Zeit",
    shortHint: "Kompakt auf max. 10 Min.",
    defaultStressBefore: null,
  },
];

export const STRESS_RATING_VALUES: readonly StressRating[] = [1, 2, 3, 4, 5];

export const STRESS_RATING_LABELS: Readonly<Record<StressRating, string>> = {
  1: "Sehr ruhig",
  2: "Entspannt",
  3: "Mittel",
  4: "Angespannt",
  5: "Sehr hoch",
};

export const MAX_LOW_TIME_SECONDS = 600;
export const HIGH_STRESS_MAX_ASANA_DIFFICULTY = 2;
const MIN_ADAPTED_BLOCK_SECONDS = 60;
const DURATION_ROUND_STEP_SECONDS = 15;
const DEFAULT_HIGH_STRESS_PRANAYAMA_SECONDS = 240;
const DEFAULT_HIGH_STRESS_RELAXATION_SECONDS = 240;
const DEFAULT_LOW_TIME_BREATH_SECONDS = 180;
const HIGH_STRESS_MAX_DURATION_SECONDS = 720;

const PREFERRED_HIGH_STRESS_PRANAYAMA_IDS: readonly string[] = [
  "pranayama_nadi_shodhana",
  "pranayama_verlaengerte_ausatmung",
  "pranayama_bauchatmung",
  "pranayama_bhramari",
  "pranayama_ruhige_fokusatmung",
  "pranayama_bauchatmung_gleichmaessig",
  "pranayama_atembeobachtung",
  "pranayama_vollstaendige_atmung",
];

const PREFERRED_HIGH_STRESS_RELAXATION_IDS: readonly string[] = [
  "relaxation_kurz_regeneration_liegen",
  "relaxation_shavasana_anspannen_loslassen",
  "relaxation_tiefenentspannung_vier_phasen",
  "relaxation_gesichtsmuskulatur_pmr",
  "relaxation_augen_palmieren",
  "relaxation_bodyscan_sitzen",
  "relaxation_bodyscan_liegen",
  "relaxation_kurz_pmr_sitzen",
];

const DEFAULT_PRANAYAMA_BREATH_RATIOS: Readonly<Record<string, string>> = {
  pranayama_nadi_shodhana: "4-4-8",
  pranayama_verlaengerte_ausatmung: "4-0-8",
  pranayama_bauchatmung: "4-0-6",
  pranayama_bauchatmung_gleichmaessig: "4-0-4",
  pranayama_bhramari: "4-0-8",
  pranayama_ruhige_fokusatmung: "4-0-6",
  pranayama_atembeobachtung: "4-0-6",
  pranayama_vollstaendige_atmung: "4-0-6",
};

const ACTIVATING_PRANAYAMA_IDS = new Set<string>(["pranayama_kapalabhati"]);

export interface AdaptSessionOptions {
  /** Optionale Progressions-Einträge aus SQLite für exakte Dauer/Atemtakte neu ergänzter Übungen. */
  readonly progressions?: readonly ProgressionRecord[];
  /** Maximale Gesamtdauer in Sekunden für den Modus "low_time" (Standard: 600s = 10 Min.). */
  readonly maxLowTimeSeconds?: number;
}

export interface AdaptedSessionResult {
  readonly session: SessionDefinition;
  readonly mood: DailyMood;
  readonly isAdapted: boolean;
  readonly durationMinutes: number;
  readonly focusLabel: string;
  readonly summaryLabel: string | null;
  readonly removedExerciseIds: readonly string[];
  readonly addedExerciseIds: readonly string[];
}

function cloneBlock(block: SessionBlock): SessionBlock {
  return {
    ...block,
    anatomicalCues: [...block.anatomicalCues],
  };
}

function cloneSession(session: SessionDefinition): SessionDefinition {
  return {
    ...session,
    blocks: session.blocks.map(cloneBlock),
  };
}

function computeSessionMinutes(blocks: readonly SessionBlock[]): number {
  const totalSeconds = blocks.reduce(
    (sum, block) => sum + Math.max(0, block.durationSeconds),
    0
  );
  return Math.max(1, Math.round(totalSeconds / 60));
}

function isExerciseSafeForUser(
  exercise: Pick<ExerciseRecord, "contraindications">,
  blockedContraindications: ReadonlySet<string>
): boolean {
  if (blockedContraindications.size === 0) {
    return true;
  }
  for (const rawContra of exercise.contraindications) {
    const normalized = normalizeContraindication(rawContra);
    if (normalized && blockedContraindications.has(normalized)) {
      return false;
    }
  }
  return true;
}

function buildProgressionsMap(
  progressions?: readonly ProgressionRecord[]
): Map<string, ProgressionRecord[]> {
  const map = new Map<string, ProgressionRecord[]>();
  if (!progressions) {
    return map;
  }
  for (const entry of progressions) {
    const bucket = map.get(entry.exercise_id);
    if (bucket) {
      bucket.push(entry);
    } else {
      map.set(entry.exercise_id, [entry]);
    }
  }
  for (const entries of map.values()) {
    entries.sort((a, b) => a.week_number - b.week_number);
  }
  return map;
}

function buildBlockFromCatalogExercise(
  exercise: ExerciseRecord,
  blockSuffix: string,
  progressionsMap: ReadonlyMap<string, readonly ProgressionRecord[]>,
  fallbackDurationSeconds: number
): SessionBlock {
  const entries = progressionsMap.get(exercise.exercise_id);
  const firstProgression = entries?.[0] ?? null;

  const defaultBreathRatio =
    exercise.category === "pranayama"
      ? (firstProgression?.breath_ratio ??
        DEFAULT_PRANAYAMA_BREATH_RATIOS[exercise.exercise_id] ??
        "4-0-8")
      : (firstProgression?.breath_ratio ?? null);

  const rawDuration =
    firstProgression?.duration_seconds ?? fallbackDurationSeconds;
  const durationSeconds = Math.max(
    MIN_ADAPTED_BLOCK_SECONDS,
    Math.min(300, rawDuration)
  );

  return {
    blockId: `${exercise.exercise_id}_adapted_${blockSuffix}`,
    exerciseId: exercise.exercise_id,
    category: exercise.category,
    nameDe: exercise.name_de,
    nameSanskrit: exercise.name_sanskrit,
    durationSeconds,
    breathRatio: defaultBreathRatio,
    anatomicalCues:
      exercise.anatomical_cues.length > 0
        ? [...exercise.anatomical_cues]
        : [
            "Aufrecht und entspannt ausrichten, Schultern locker sinken lassen.",
            "Ruhig und gleichmäßig durch die Nase atmen.",
          ],
    audioAssetKey: exercise.audio_asset_key,
  };
}

function createUniversalCalmFallbackBlock(): SessionBlock {
  return {
    blockId: "universal_calm_breath_0",
    exerciseId: null,
    nameDe: "Ruhige Ausatem-Regulation",
    nameSanskrit: null,
    durationSeconds: 300,
    breathRatio: "4-0-8",
    anatomicalCues: [
      "Bequem sitzen oder liegen, Kiefer und Schultern bewusst lösen.",
      "4 Sekunden ruhig durch die Nase einatmen, 8 Sekunden langsam ausatmen.",
    ],
    audioAssetKey: null,
  };
}

function rankCalmingPranayama(
  exercises: readonly ExerciseRecord[]
): ExerciseRecord[] {
  return exercises
    .filter(
      (ex) =>
        ex.category === "pranayama" &&
        !ACTIVATING_PRANAYAMA_IDS.has(ex.exercise_id) &&
        ex.difficulty <= HIGH_STRESS_MAX_ASANA_DIFFICULTY
    )
    .sort((a, b) => {
      const idxA = PREFERRED_HIGH_STRESS_PRANAYAMA_IDS.indexOf(a.exercise_id);
      const idxB = PREFERRED_HIGH_STRESS_PRANAYAMA_IDS.indexOf(b.exercise_id);
      const rankA = idxA === -1 ? 999 : idxA;
      const rankB = idxB === -1 ? 999 : idxB;
      if (rankA !== rankB) return rankA - rankB;

      const stressA =
        a.goals.includes("stress_relief") || a.goals.includes("sleep") ? 0 : 1;
      const stressB =
        b.goals.includes("stress_relief") || b.goals.includes("sleep") ? 0 : 1;
      if (stressA !== stressB) return stressA - stressB;

      if (a.difficulty !== b.difficulty) return a.difficulty - b.difficulty;
      return a.exercise_id.localeCompare(b.exercise_id);
    });
}

function rankRelaxations(
  exercises: readonly ExerciseRecord[]
): ExerciseRecord[] {
  return exercises
    .filter((ex) => ex.category === "relaxation")
    .sort((a, b) => {
      const idxA = PREFERRED_HIGH_STRESS_RELAXATION_IDS.indexOf(a.exercise_id);
      const idxB = PREFERRED_HIGH_STRESS_RELAXATION_IDS.indexOf(b.exercise_id);
      const rankA = idxA === -1 ? 999 : idxA;
      const rankB = idxB === -1 ? 999 : idxB;
      if (rankA !== rankB) return rankA - rankB;

      const stressA =
        a.goals.includes("stress_relief") || a.goals.includes("sleep") ? 0 : 1;
      const stressB =
        b.goals.includes("stress_relief") || b.goals.includes("sleep") ? 0 : 1;
      if (stressA !== stressB) return stressA - stressB;

      if (a.difficulty !== b.difficulty) return a.difficulty - b.difficulty;
      return a.exercise_id.localeCompare(b.exercise_id);
    });
}

/**
 * Skaliert Blockdauern deterministisch nach unten, sodass die Gesamtdauer
 * garantiert <= `maxTotalSeconds` liegt (Mindestdauer 60s pro Block, sofern
 * die Blockanzahl dies zulässt).
 */
function capBlocksTotalDuration(
  blocks: readonly SessionBlock[],
  maxTotalSeconds: number
): SessionBlock[] {
  if (blocks.length === 0) {
    return [];
  }

  const cloned = blocks.map(cloneBlock);
  const currentTotal = cloned.reduce((sum, b) => sum + b.durationSeconds, 0);
  if (currentTotal <= maxTotalSeconds) {
    return cloned;
  }

  const effectiveMinPerBlock = Math.min(
    MIN_ADAPTED_BLOCK_SECONDS,
    Math.max(15, Math.floor(maxTotalSeconds / cloned.length))
  );

  const scaleFactor = maxTotalSeconds / currentTotal;
  const scaled = cloned.map((block) => {
    const raw = block.durationSeconds * scaleFactor;
    const floored =
      Math.floor(raw / DURATION_ROUND_STEP_SECONDS) *
      DURATION_ROUND_STEP_SECONDS;
    return {
      ...block,
      durationSeconds: Math.max(effectiveMinPerBlock, floored),
    };
  });

  let total = scaled.reduce((sum, b) => sum + b.durationSeconds, 0);
  let safetyCounter = 0;
  while (total > maxTotalSeconds && safetyCounter < 500) {
    safetyCounter += 1;
    let longestIdx = -1;
    let longestDuration = effectiveMinPerBlock;

    for (let i = 0; i < scaled.length; i += 1) {
      const candidate = scaled[i];
      if (candidate && candidate.durationSeconds > longestDuration) {
        longestDuration = candidate.durationSeconds;
        longestIdx = i;
      }
    }

    if (longestIdx === -1) {
      break;
    }

    const target = scaled[longestIdx]!;
    const decrement = Math.min(
      DURATION_ROUND_STEP_SECONDS,
      target.durationSeconds - effectiveMinPerBlock,
      total - maxTotalSeconds
    );
    if (decrement <= 0) {
      break;
    }
    scaled[longestIdx] = {
      ...target,
      durationSeconds: target.durationSeconds - decrement,
    };
    total -= decrement;
  }

  return scaled;
}

function isBreathBlock(
  block: SessionBlock,
  exerciseById: ReadonlyMap<string, ExerciseRecord>
): boolean {
  if (block.breathRatio !== null) {
    return true;
  }
  if (!block.exerciseId) {
    return false;
  }
  const ex = exerciseById.get(block.exerciseId);
  return ex?.category === "pranayama";
}

function isCoreMovementBlock(
  block: SessionBlock,
  exerciseById: ReadonlyMap<string, ExerciseRecord>
): boolean {
  if (!block.exerciseId) {
    return block.breathRatio === null;
  }
  const ex = exerciseById.get(block.exerciseId);
  if (!ex) {
    return block.breathRatio === null;
  }
  return (
    ex.category === "asana" ||
    ex.category === "bandha" ||
    ex.category === "warmup"
  );
}

/**
 * Reine, UI-unabhängige, deterministische Anpassungs-Engine für den
 * Tagesform-Check vor Session-Start (Phase 4 / P4.2).
 *
 * - `"normal"`: Geplante Session bleibt unverändert.
 * - `"high_stress"`: Streicht anstrengende Asanas (`difficulty >= 3`) sowie
 *   aktivierende/belastende Übungen und priorisiert stattdessen sichere
 *   `pranayama`- und `relaxation`-Übungen aus dem lokalen Katalog unter
 *   strenger Beachtung von `userContraindications`.
 * - `"low_time"`: Kürzt die geplante Session auf maximal 10 Minuten (600s),
 *   behält aber mindestens 1 Atem- und 1 Kernübung bei (soweit sicher verfügbar).
 */
export function adaptSessionForMood(
  session: SessionDefinition,
  mood: DailyMood,
  allExercises: readonly ExerciseRecord[],
  userContraindications: readonly string[] = [],
  options: AdaptSessionOptions = {}
): AdaptedSessionResult {
  if (mood === "normal") {
    const unchanged = cloneSession(session);
    return {
      session: unchanged,
      mood: "normal",
      isAdapted: false,
      durationMinutes: computeSessionMinutes(unchanged.blocks),
      focusLabel: unchanged.title ?? "Geplante Einheit",
      summaryLabel: null,
      removedExerciseIds: [],
      addedExerciseIds: [],
    };
  }

  const exerciseById = new Map<string, ExerciseRecord>();
  for (const ex of allExercises) {
    exerciseById.set(ex.exercise_id, ex);
  }

  const blockedContraindications = expandUserContraindications(
    userContraindications
  );
  const safeExercises = filterSafeExercisesLocally(
    allExercises,
    userContraindications
  );
  const progressionsMap = buildProgressionsMap(options.progressions);

  const calmingPranayamas = rankCalmingPranayama(safeExercises);
  const fallbackSafePranayamas =
    calmingPranayamas.length > 0
      ? calmingPranayamas
      : safeExercises.filter(
          (ex) =>
            ex.category === "pranayama" &&
            !ACTIVATING_PRANAYAMA_IDS.has(ex.exercise_id)
        );
  const safeRelaxations = rankRelaxations(safeExercises);

  if (mood === "high_stress") {
    const removedExerciseIds: string[] = [];
    const addedExerciseIds: string[] = [];
    const keptPranayama: SessionBlock[] = [];
    const keptRelaxation: SessionBlock[] = [];
    const keptGentleOther: SessionBlock[] = [];
    const usedIds = new Set<string>();

    for (const block of session.blocks) {
      const ex = block.exerciseId ? exerciseById.get(block.exerciseId) : undefined;

      // Harter Safety-Check: keine kontraindizierte Übung behalten
      if (ex && !isExerciseSafeForUser(ex, blockedContraindications)) {
        removedExerciseIds.push(ex.exercise_id);
        continue;
      }

      // Anstrengende Asanas (difficulty >= 3) sowie sonstige anstrengende/aktivierende Übungen streichen
      if (
        ex &&
        ((ex.category === "asana" &&
          ex.difficulty > HIGH_STRESS_MAX_ASANA_DIFFICULTY) ||
          ex.difficulty > HIGH_STRESS_MAX_ASANA_DIFFICULTY ||
          ACTIVATING_PRANAYAMA_IDS.has(ex.exercise_id))
      ) {
        removedExerciseIds.push(ex.exercise_id);
        continue;
      }

      if (ex?.category === "pranayama" || (!ex && block.breathRatio !== null)) {
        keptPranayama.push(cloneBlock(block));
        if (block.exerciseId) usedIds.add(block.exerciseId);
      } else if (ex?.category === "relaxation") {
        keptRelaxation.push(cloneBlock(block));
        if (block.exerciseId) usedIds.add(block.exerciseId);
      } else {
        keptGentleOther.push(cloneBlock(block));
        if (block.exerciseId) usedIds.add(block.exerciseId);
      }
    }

    const finalPranayama: SessionBlock[] = keptPranayama.slice(0, 2);
    const finalRelaxation: SessionBlock[] = keptRelaxation.slice(0, 1);

    // Sicherstellen, dass mind. 1 sichere beruhigende Atemübung enthalten ist
    if (finalPranayama.length === 0) {
      const candidate = fallbackSafePranayamas.find(
        (ex) => !usedIds.has(ex.exercise_id)
      );
      if (candidate) {
        finalPranayama.push(
          buildBlockFromCatalogExercise(
            candidate,
            "stress_breath",
            progressionsMap,
            DEFAULT_HIGH_STRESS_PRANAYAMA_SECONDS
          )
        );
        usedIds.add(candidate.exercise_id);
        addedExerciseIds.push(candidate.exercise_id);
      }
    }

    // Sicherstellen, dass mind. 1 sichere Entspannungsübung enthalten ist
    if (finalRelaxation.length === 0) {
      const candidate = safeRelaxations.find(
        (ex) => !usedIds.has(ex.exercise_id)
      );
      if (candidate) {
        finalRelaxation.push(
          buildBlockFromCatalogExercise(
            candidate,
            "stress_relax",
            progressionsMap,
            DEFAULT_HIGH_STRESS_RELAXATION_SECONDS
          )
        );
        usedIds.add(candidate.exercise_id);
        addedExerciseIds.push(candidate.exercise_id);
      }
    }

    // Maximal 1 sanfte Mobilisations-/Halteübung (difficulty <= 2) behalten,
    // damit Pranayama und Entspannung klar dominieren.
    const keptGentleLimited = keptGentleOther.slice(0, 1);
    for (const dropped of keptGentleOther.slice(1)) {
      if (dropped.exerciseId) {
        removedExerciseIds.push(dropped.exerciseId);
      }
    }

    let assembledBlocks: SessionBlock[] = [
      ...finalPranayama,
      ...keptGentleLimited,
      ...finalRelaxation,
    ];

    // Falls auch nach Ergänzung noch zu wenig Blöcke vorhanden sind, zweite sichere
    // Entspannungs- oder Atemübung ergänzen.
    if (assembledBlocks.length < 2) {
      const extraBreath = fallbackSafePranayamas.find(
        (ex) => !usedIds.has(ex.exercise_id)
      );
      if (extraBreath) {
        assembledBlocks.unshift(
          buildBlockFromCatalogExercise(
            extraBreath,
            "stress_breath_extra",
            progressionsMap,
            DEFAULT_HIGH_STRESS_PRANAYAMA_SECONDS
          )
        );
        usedIds.add(extraBreath.exercise_id);
        addedExerciseIds.push(extraBreath.exercise_id);
      }
    }

    if (assembledBlocks.length === 0) {
      assembledBlocks = [createUniversalCalmFallbackBlock()];
    }

    const cappedBlocks = capBlocksTotalDuration(
      assembledBlocks,
      HIGH_STRESS_MAX_DURATION_SECONDS
    );
    const durationMinutes = computeSessionMinutes(cappedBlocks);
    const focusLabel = "Nervensystem-Reset";
    const summaryLabel = `Angepasst: ${durationMinutes} Min. · Fokus ${focusLabel}`;

    return {
      session: {
        ...session,
        title: `Nervensystem-Reset · ${durationMinutes} Min.`,
        transitionDurationSeconds:
          session.transitionDurationSeconds ?? DEFAULT_TRANSITION_SECONDS,
        blocks: cappedBlocks,
      },
      mood: "high_stress",
      isAdapted: true,
      durationMinutes,
      focusLabel,
      summaryLabel,
      removedExerciseIds,
      addedExerciseIds,
    };
  }

  // mood === "low_time"
  const maxSeconds = Math.max(
    180,
    Math.floor(options.maxLowTimeSeconds ?? MAX_LOW_TIME_SECONDS)
  );
  const removedExerciseIds: string[] = [];
  const addedExerciseIds: string[] = [];

  const safeOriginalBlocks: SessionBlock[] = [];
  for (const block of session.blocks) {
    const ex = block.exerciseId ? exerciseById.get(block.exerciseId) : undefined;
    if (ex && !isExerciseSafeForUser(ex, blockedContraindications)) {
      removedExerciseIds.push(ex.exercise_id);
      continue;
    }
    safeOriginalBlocks.push(cloneBlock(block));
  }

  const breathIndices: number[] = [];
  const coreIndices: number[] = [];
  const otherIndices: number[] = [];

  safeOriginalBlocks.forEach((block, index) => {
    if (isBreathBlock(block, exerciseById)) {
      breathIndices.push(index);
    } else if (isCoreMovementBlock(block, exerciseById)) {
      coreIndices.push(index);
    } else {
      otherIndices.push(index);
    }
  });

  // Mindestens 1 Atemübung + 1 Kernübung auswählen (in ursprünglicher Reihenfolge, max. 3 Blöcke)
  const selectedIndexSet = new Set<number>();

  if (breathIndices.length > 0) {
    selectedIndexSet.add(breathIndices[0]!);
  }

  if (coreIndices.length > 0) {
    // Bevorzuge gezielte Kernübung (bandha oder asana) vor reinem Warmup
    const preferredCoreIdx =
      coreIndices.find((idx) => {
        const exId = safeOriginalBlocks[idx]?.exerciseId;
        const cat = exId ? exerciseById.get(exId)?.category : undefined;
        return cat === "bandha" || cat === "asana";
      }) ?? coreIndices[0]!;
    selectedIndexSet.add(preferredCoreIdx);
  } else if (otherIndices.length > 0) {
    selectedIndexSet.add(otherIndices[0]!);
  }

  const MAX_LOW_TIME_BLOCKS = 3;
  // Optional 3. Block ergänzen (z. B. Entspannung oder weitere Kernübung)
  const remainingCandidates = [
    ...otherIndices,
    ...coreIndices,
    ...breathIndices,
  ];
  for (const idx of remainingCandidates) {
    if (selectedIndexSet.size >= MAX_LOW_TIME_BLOCKS) {
      break;
    }
    selectedIndexSet.add(idx);
  }

  const selectedBlocks: SessionBlock[] = [];
  safeOriginalBlocks.forEach((block, index) => {
    if (selectedIndexSet.has(index)) {
      selectedBlocks.push(block);
    } else if (block.exerciseId) {
      removedExerciseIds.push(block.exerciseId);
    }
  });

  const usedIds = new Set(
    selectedBlocks
      .map((b) => b.exerciseId)
      .filter((id): id is string => typeof id === "string")
  );

  // Falls die ursprüngliche Session keine sichere Atemübung enthielt, eine sichere ergänzen
  const hasBreathBlock = selectedBlocks.some((block) =>
    isBreathBlock(block, exerciseById)
  );
  if (!hasBreathBlock) {
    const safeBreath = fallbackSafePranayamas.find(
      (ex) => !usedIds.has(ex.exercise_id)
    );
    if (safeBreath) {
      selectedBlocks.unshift(
        buildBlockFromCatalogExercise(
          safeBreath,
          "lowtime_breath",
          progressionsMap,
          DEFAULT_LOW_TIME_BREATH_SECONDS
        )
      );
      usedIds.add(safeBreath.exercise_id);
      addedExerciseIds.push(safeBreath.exercise_id);
    }
  }

  let finalBlocks = selectedBlocks.slice(0, MAX_LOW_TIME_BLOCKS);
  if (finalBlocks.length === 0) {
    finalBlocks = [createUniversalCalmFallbackBlock()];
  }

  const cappedBlocks = capBlocksTotalDuration(finalBlocks, maxSeconds);
  const durationMinutes = computeSessionMinutes(cappedBlocks);
  const focusLabel = "Kompakte Kernroutine";
  const summaryLabel = `Angepasst: ${durationMinutes} Min. · Fokus ${focusLabel}`;

  return {
    session: {
      ...session,
      title: `Kompakt · ${session.title ?? "Heutige Einheit"}`,
      transitionDurationSeconds:
        session.transitionDurationSeconds ?? DEFAULT_TRANSITION_SECONDS,
      blocks: cappedBlocks,
    },
    mood: "low_time",
    isAdapted: true,
    durationMinutes,
    focusLabel,
    summaryLabel,
    removedExerciseIds,
    addedExerciseIds,
  };
}

/**
 * Formatiert einen Session-Modus aus `session_logs` nüchtern auf Deutsch.
 */
export function formatSessionModeLabel(mode: SessionMode): string {
  switch (mode) {
    case "plan":
      return "Wochenplan";
    case "single_exercise":
      return "Einzelübung";
    case "free_timer":
      return "Freier Atemtimer";
  }
}

/**
 * Formatiert einen ISO-Zeitstempel ruhig als deutsches Datum (z. B. "11.12.2026").
 */
export function formatSessionLogDate(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return isoTimestamp.slice(0, 10);
  }
  const day = String(parsed.getDate()).padStart(2, "0");
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  const year = parsed.getFullYear();
  return `${day}.${month}.${year}`;
}

/**
 * Formatiert optionale Stress-Werte (davor/danach) sachlich für das Protokoll.
 */
export function formatStressSummary(
  stressBefore: number | null,
  stressAfter: number | null
): string | null {
  if (stressBefore !== null && stressAfter !== null) {
    return `Stress ${stressBefore} → ${stressAfter}`;
  }
  if (stressAfter !== null) {
    return `Stress danach ${stressAfter}/5`;
  }
  if (stressBefore !== null) {
    return `Stress davor ${stressBefore}/5`;
  }
  return null;
}
